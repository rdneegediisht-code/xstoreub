import { makeOrderId, getOrder, putOrder, listAllOrders } from '../_lib/orders.js';
import { orderMessage, sendTelegram } from '../_lib/telegram.js';
import { cleanupExpiredOrders } from '../_lib/wire.js';

function isValidClientId(id) {
  return typeof id === 'string' && /^[A-Z0-9]{4,10}$/.test(id);
}

export async function onRequestPost(context) {
  const { orderId: clientOrderId, items, subtotal, deliveryFee, total, customer, paymentMethod } = await context.request.json();
  const isWire = paymentMethod === 'wire';

  if (!Array.isArray(items) || items.length === 0 || !customer || !customer.name || !customer.phone || !customer.address) {
    return new Response(JSON.stringify({ error: 'Захиалгын мэдээлэл дутуу байна.' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    // Хэрэглэгч захиалгын кодыг мөнгө шилжүүлэхээсээ өмнө харах ёстой тул
    // тэр код (client-ээс ирсэн) аль хэдийн банкны гүйлгээний утга дээр
    // бичигдсэн байж болно — боломжтой бол яг тэр кодыг ашиглана.
    // Хэрэв ямар нэг шалтгаанаар давхцаж байвал (маш ховор тохиолдол)
    // шинээр үүсгэнэ.
    let orderId = null;
    if (isValidClientId(clientOrderId) && !(await getOrder(context.env.XSTORE_KV, clientOrderId))) {
      orderId = clientOrderId;
    } else {
      orderId = makeOrderId();
      for (let i = 0; i < 3 && (await getOrder(context.env.XSTORE_KV, orderId)); i++) {
        orderId = makeOrderId();
      }
    }

    var order = {
      id: orderId,
      createdAt: new Date().toISOString(),
      items, subtotal, deliveryFee: deliveryFee || 0, total, customer,
      status: 'pending',
      paymentMethod: isWire ? 'wire' : 'bank',
    };
    await putOrder(context.env.XSTORE_KV, order);
  } catch (err) {
    return new Response(JSON.stringify({ error: 'Захиалга хадгалахад алдаа гарлаа', details: err.message }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }

  // Wire-ээр төлөх захиалгад төлбөр төлөгдсөний дараа л Telegram-д мэдэгдэнэ (wire-webhook / wire.js).
  // Дансаар шилжүүлэх захиалгад төлбөрийг автоматаар мэдэх боломжгүй тул шууд мэдэгдэнэ.
  if (!isWire) {
    const tg = sendTelegram(context.env, orderMessage(order, '🛍️ Шинэ захиалга (дансаар шилжүүлэх)'));
    if (context.waitUntil) context.waitUntil(tg); else await tg;
  }

  // Шинэ захиалга орох бүрт хуучирсан төлөгдөөгүй Wire захиалгыг дэвсгэрт цэвэрлэнэ.
  if (context.waitUntil) {
    context.waitUntil(
      listAllOrders(context.env.XSTORE_KV)
        .then((all) => cleanupExpiredOrders(context.env, all))
        .catch((e) => console.error('cleanup failed:', e.message))
    );
  }

  return new Response(JSON.stringify({ orderId: order.id }), {
    headers: { 'Content-Type': 'application/json' },
  });
}
