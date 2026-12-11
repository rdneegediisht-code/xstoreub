import { listAllOrders } from '../_lib/orders.js';
import { reconcileOrder, cleanupExpiredOrders } from '../_lib/wire.js';

export async function onRequestGet(context) {
  const suppliedPassword = context.request.headers.get('x-admin-password') || '';
  const adminPassword = context.env.ADMIN_PASSWORD;

  if (!adminPassword) {
    return new Response(JSON.stringify({ error: 'ADMIN_PASSWORD Cloudflare дээр тохируулагдаагүй байна.' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }
  if (suppliedPassword !== adminPassword) {
    return new Response(JSON.stringify({ error: 'Нэвтрэх эрхгүй.' }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    let orders = await listAllOrders(context.env.XSTORE_KV);
    const removed = new Set(await cleanupExpiredOrders(context.env, orders));
    if (removed.size) orders = orders.filter((o) => !removed.has(o.id));
    // Wire-ээр төлөх гэж оролдсон, төлөгдөөгүй захиалгуудын төлбөрийг автоматаар шалгана (сүүлийн 20)
    const toCheck = orders
      .filter((o) => o.wirePaymentIntent && !o.paid && o.status !== 'cancelled')
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 20);
    await Promise.all(toCheck.map((o) => reconcileOrder(context.env, o)));
    orders.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return new Response(JSON.stringify({ orders }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: 'Захиалга ачаалахад алдаа гарлаа', details: err.message }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }
}
