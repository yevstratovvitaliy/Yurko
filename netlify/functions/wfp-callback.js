// serviceUrl: WayForPay повідомляє сервер про результат оплати.
// Перевіряємо підпис, надсилаємо покупцю посилання на email, а вам — сповіщення в Telegram.
const { resolveProduct, parseBody, hmacMd5, skuFromOrder, telegram, downloadLinks, sendEmail } = require('./_lib');

// Якщо покупець прийшов з бота — пишемо йому в Telegram і ставимо пропозицію розбору на 3-й день.
// Повторний callback від WayForPay нічого не дублює (позначка notified).
async function notifyBuyer(event, orderRef, name, links) {
  const { store, send, T } = require('./_bot');
  const db = store(event);
  const o = await db.get('o/' + orderRef);
  if (!o || o.notified) return;
  o.notified = true;
  await db.setJSON('o/' + orderRef, o);
  const u = (await db.get('u/' + o.tg)) || { id: o.tg, source: 'site' };
  u.bought_at = u.bought_at || Date.now();
  u.upsell_at = u.upsell_at || u.bought_at + 72 * 3600e3;
  u.purchases = [...(u.purchases || []), { sku: o.sku, ref: orderRef, at: Date.now() }];
  await db.setJSON('u/' + o.tg, u);
  const files = links.map(l => [{ text: '⬇️ ' + l.file, url: l.url }]);
  await send(o.tg, T.paid(name), files);
}

exports.handler = async (event) => {
  const d = parseBody(event);

  const expected = hmacMd5([
    d.merchantAccount, d.orderReference, d.amount, d.currency,
    d.authCode, d.cardPan, d.transactionStatus, d.reasonCode
  ].join(';'));

  if (!d.orderReference || expected !== d.merchantSignature) {
    return { statusCode: 400, body: 'bad signature' };
  }

  if (d.transactionStatus === 'Approved') {
    const sku = skuFromOrder(d.orderReference);
    const p = resolveProduct(sku) || { name: sku };
    const links = downloadLinks(d.orderReference);
    await sendEmail(d.email, `Ваші документи: ${p.name}`,
      `<p>Дякуємо за покупку.</p><p>Посилання на завантаження:</p><ul>${links.map(l => `<li><a href="${l.url}">${l.file}</a></li>`).join('')}</ul>` +
      `<p>Якщо виникнуть питання, просто дайте відповідь на цей лист.</p><p>Юрко</p>`);
    await telegram(`💳 Оплата ${d.amount} грн\n${p.name}\n${d.email || ''} ${d.phone || ''}\n${d.orderReference}`);
    await notifyBuyer(event, d.orderReference, p.name, links).catch(e => console.error('bot notify', e.message));
  }

  const time = Math.floor(Date.now() / 1000);
  const status = 'accept';
  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderReference: d.orderReference, status, time, signature: hmacMd5([d.orderReference, status, time].join(';')) })
  };
};
