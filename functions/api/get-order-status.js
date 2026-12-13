import { getOrder, listAllOrders } from '../_lib/orders.js';
import { reconcileOrder } from '../_lib/wire.js';

// Хэрэглэгчид зөвхөн барааны нэр, тоо, үнийг л харуулна (хаяг, утас биш).
function publicItems(order) {
  return (order.items || []).map((i) => ({ name: String(i.name || ''), qty: Number(i.qty) || 1, price: Number(i.price) || 0 }));
}

function normalizePhone(phone) {
  return (phone || '').replace(/\D/g, '').slice(-8);
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const id = (url.searchParams.get('id') || '').trim().toUpperCase();
  const phone = (url.searchParams.get('phone') || '').trim();

  if (!id && !phone) {
    return new Response(JSON.stringify({ error: 'Захиалгын дугаар эсвэл утасны дугаар шаардлагатай.' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    if (id) {
      // ID мэдэгдэж байгаа тохиолдолд бүх захиалгыг жагсаах шаардлагагүй,
      // яг тэр key-г л шууд уншина — хурдан бөгөөд бусад захиалгад хамаагүй.
      let order = await getOrder(context.env.XSTORE_KV, id);
      if (order) order = await reconcileOrder(context.env, order);
      if (!order) {
        return new Response(JSON.stringify({ error: 'Захиалга олдсонгүй.' }), {
          status: 404, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({
        order: { id: order.id, status: order.status, total: order.total, createdAt: order.createdAt, note: order.note || '', paid: !!order.paid, items: publicItems(order) },
      }), { headers: { 'Content-Type': 'application/json' } });
    }

    const orders = await listAllOrders(context.env.XSTORE_KV);
    const normalizedPhone = normalizePhone(phone);
    const matches = orders
      .filter((o) => normalizePhone(o.customer && o.customer.phone) === normalizedPhone)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map((o) => ({ id: o.id, status: o.status, total: o.total, createdAt: o.createdAt, note: o.note || '', paid: !!o.paid, items: publicItems(o) }));

    if (matches.length === 0) {
      return new Response(JSON.stringify({ error: 'Энэ дугаартай захиалга олдсонгүй.' }), {
        status: 404, headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ orders: matches }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: 'Захиалга хайхад алдаа гарлаа', details: err.message }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }
}
