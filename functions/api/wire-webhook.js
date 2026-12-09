import { getOrder, putOrder } from '../_lib/orders.js';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// Header: WirePayment-Signature: t=<unix>,v1=<hex hmac-sha256 of "t.rawBody">
// (формат нь Wire SDK-уудаас; docs-оор батлагдаагүй)
async function verify(raw, header, secret) {
  const parts = Object.fromEntries(
    header.split(',').map((s) => { const i = s.indexOf('='); return [s.slice(0, i).trim(), s.slice(i + 1).trim()]; })
  );
  if (!parts.t || !parts.v1) return 'header format';
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return 'timestamp';
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${parts.t}.${raw}`));
  return safeEqual(toHex(sig), parts.v1) ? null : 'signature mismatch';
}

export async function onRequestPost({ request, env }) {
  if (!env.WIRE_WEBHOOK_SECRET) return json({ error: 'WIRE_WEBHOOK_SECRET тохируулагдаагүй' }, 500);

  const raw = await request.text();
  const header = request.headers.get('WirePayment-Signature') || '';
  const problem = await verify(raw, header, env.WIRE_WEBHOOK_SECRET);
  if (problem) {
    console.error('Wire webhook rejected:', problem, 'header:', header.slice(0, 40));
    return json({ error: 'invalid signature', reason: problem }, 400);
  }

  let event;
  try { event = JSON.parse(raw); } catch { return json({ error: 'bad json' }, 400); }
  console.log('Wire event:', event.type, event.id);

  // Төлбөр амжилттай болсон event-ийг л боловсруулна (нэр нь docs-оор баталгаажуулах).
  const type = String(event.type || '');
  const obj = (event.data && (event.data.object || event.data)) || {};
  if (/succeeded|paid|completed/.test(type)) {
    const orderId = obj.metadata && (obj.metadata.order_id || obj.metadata.orderId);
    if (orderId) {
      const order = await getOrder(env.XSTORE_KV, orderId);
      if (order && order.status === 'pending') {
        if (obj.amount !== undefined && Number(obj.amount) !== Number(order.total)) {
          console.error('Wire amount mismatch', order.id, obj.amount, order.total);
          return json({ received: true, ignored: 'amount mismatch' });
        }
        order.status = 'confirmed';
        order.paid = true;
        order.paymentRef = obj.id || event.id || '';
        await putOrder(env.XSTORE_KV, order);

        if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
          try {
            await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: `✅ Wire төлбөр төлөгдлөө: захиалга #${order.id}` }),
            });
          } catch (e) { console.error('Telegram failed:', e.message); }
        }
      }
    }
  }
  return json({ received: true });
}
