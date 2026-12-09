import { getOrder, putOrder } from '../_lib/orders.js';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

const WIRE_API = 'https://api.wire.mn/v1';

async function wirePost(path, body, apiKey, idempotencyKey) {
  const res = await fetch(`${WIRE_API}${path}`, {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('Wire API error', path, res.status, JSON.stringify(data).slice(0, 300));
    const err = new Error(`Wire ${path} ${res.status}`);
    err.detail = JSON.stringify(data).slice(0, 300);
    throw err;
  }
  return data;
}

// Body: { orderId }. Дүнг client-ээс биш, KV дахь захиалгаас авна (хуурамч дүнгээс сэргийлнэ).
export async function onRequestPost({ request, env }) {
  if (!env.WIRE_API_KEY) return json({ error: 'WIRE_API_KEY тохируулагдаагүй байна.' }, 500);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const orderId = String(body.orderId || '').trim().toUpperCase();
  if (!orderId) return json({ error: 'orderId шаардлагатай.' }, 400);

  const order = await getOrder(env.XSTORE_KV, orderId);
  if (!order) return json({ error: 'Захиалга олдсонгүй.' }, 404);
  if (order.paid) return json({ error: 'Энэ захиалга аль хэдийн төлөгдсөн.' }, 400);

  // Өмнө үүссэн, хугацаа нь дуусаагүй checkout байвал дахин ашиглана.
  if (order.wireCheckoutUrl && order.wireCheckoutAt && Date.now() - order.wireCheckoutAt < 10 * 60 * 1000) {
    return json({ url: order.wireCheckoutUrl });
  }

  const t0 = Date.now();
  const origin = new URL(request.url).origin;
  const attempt = Date.now(); // дахин оролдлогын үед шинэ idempotency key

  try {
    const pi = await wirePost('/payment_intents', {
      amount: Math.round(Number(order.total)),
      currency: 'MNT',
      description: `Захиалга #${order.id}`,
      metadata: { order_id: order.id },
    }, env.WIRE_API_KEY, `order-${order.id}-create-${attempt}`);

    const session = await wirePost('/checkout/sessions', {
      payment_intent: pi.id,
      success_url: `${origin}/?paid=${encodeURIComponent(order.id)}`,
      cancel_url: `${origin}/?cancelled=${encodeURIComponent(order.id)}`,
    }, env.WIRE_API_KEY, `order-${order.id}-checkout-${attempt}`);

    console.log('Wire timing ms:', Date.now() - t0);
    order.wirePaymentIntent = pi.id;
    order.wireCheckoutUrl = session.url;
    order.wireCheckoutAt = Date.now();
    await putOrder(env.XSTORE_KV, order);

    return json({ url: session.url });
  } catch (e) {
    console.error('create-payment failed:', e.message, e.detail || '');
    return json({ error: 'Төлбөр үүсгэхэд алдаа гарлаа. Дахин оролдоно уу.', details: `${e.name}: ${e.message} ${e.detail || ''}`.trim() }, 502);
  }
}
