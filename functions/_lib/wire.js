import { putOrder } from './orders.js';

// Wire-аас payment_intent-ийн төлвийг асууж, амжилттай бол захиалгыг автоматаар
// "төлсөн" (paid) болгоно. Webhook ирэхгүй/хоцорсон үед нөөц болж ажиллана.
// Зөвхөн Wire-ээр төлөх гэж оролдсон (wirePaymentIntent-тэй), төлөгдөөгүй захиалгад ажиллана.
export async function reconcileOrder(env, order) {
  if (!env.WIRE_API_KEY || !order || order.paid || !order.wirePaymentIntent) return order;
  if (order.status === 'cancelled') return order;
  try {
    const res = await fetch(`https://api.wire.mn/v1/payment_intents/${encodeURIComponent(order.wirePaymentIntent)}`, {
      headers: { Authorization: `Bearer ${env.WIRE_API_KEY}` },
      signal: AbortSignal.timeout(6000),
    });
    const pi = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error('reconcile Wire error', order.id, res.status, JSON.stringify(pi).slice(0, 200));
      return order;
    }
    console.log('reconcile', order.id, 'PI status:', pi.status);
    const ok = /^(succeeded|paid|completed)$/.test(String(pi.status || ''));
    const amountOk = pi.amount === undefined || Number(pi.amount) === Math.round(Number(order.total));
    if (!ok || !amountOk) return order;

    if (order.status === 'pending') order.status = 'confirmed';
    order.paid = true;
    order.paymentRef = pi.id;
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
  } catch (e) {
    console.error('reconcile failed', order.id, e.message);
  }
  return order;
}
