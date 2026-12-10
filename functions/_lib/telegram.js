// Захиалгын дэлгэрэнгүй мэдээлэлтэй Telegram мэдэгдэл
export function orderMessage(order, header) {
  const c = order.customer || {};
  const itemsText = (order.items || [])
    .map((i) => `• ${i.name} x${i.qty} — ${Number(i.price * i.qty).toLocaleString('en-US')}₮`)
    .join('\n');
  return (
    `${header} #${order.id}\n\n${itemsText}\n\n` +
    `Хүргэлт: ${Number(order.deliveryFee || 0).toLocaleString('en-US')}₮\n` +
    `Нийт: ${Number(order.total).toLocaleString('en-US')}₮\n\n` +
    `👤 ${c.name}\n📞 ${c.phone}\n📍 ${c.address}` +
    (c.note ? `\n📝 ${c.note}` : '')
  );
}

export async function sendTelegram(env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  try {
    await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }),
    });
  } catch (e) { console.error('Telegram failed:', e.message); }
}

export function notifyPaid(env, order) {
  return sendTelegram(env, orderMessage(order, '✅ ТӨЛБӨР ТӨЛӨГДЛӨӨ — Захиалга'));
}
