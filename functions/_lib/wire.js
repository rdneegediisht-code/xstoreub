import { putOrder, deleteOrder } from './orders.js';
import { notifyPaid } from './telegram.js';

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

    await notifyPaid(env, order);
  } catch (e) {
    console.error('reconcile failed', order.id, e.message);
  }
  return order;
}

// Wire-ээр төлөх гэж оролдсон ч 24 цагийн дотор төлөгдөөгүй захиалгыг автоматаар устгана.
// Устгахаас өмнө Wire-ээс төлбөрийг дахин шалгаж, төлөгдсөн бол устгахгүй.
// Дансаар шилжүүлэх захиалгыг админ гараар баталгаажуулдаг тул хөндөхгүй.
export const UNPAID_TTL_MS = 24 * 60 * 60 * 1000;

export async function cleanupExpiredOrders(env, orders) {
  const now = Date.now();
  const expired = orders.filter((o) =>
    (o.paymentMethod === 'wire' || o.wirePaymentIntent) &&
    !o.paid && o.status === 'pending' &&
    now - new Date(o.createdAt).getTime() > UNPAID_TTL_MS
  );
  const removedIds = [];
  await Promise.all(expired.map(async (o) => {
    const fresh = await reconcileOrder(env, o);
    if (fresh.paid) return; // төлөгдсөн байсан: устгахгүй
    await deleteOrder(env.XSTORE_KV, o.id);
    removedIds.push(o.id);
  }));
  return removedIds;
}
