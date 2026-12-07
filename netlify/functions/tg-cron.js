// Планувальник бота (кожні 15 хв, див. netlify.toml):
//  • через годину після /start — одне нагадування тим, хто не купив;
//  • через 72 год після оплати — пропозиція розбору юриста.
const { store, send, T, KB } = require('./_bot');

exports.handler = async (event) => {
  const db = store(event);
  const t = Date.now();
  const { blobs } = await db.list({ prefix: 'u/' });
  let reminded = 0, upsold = 0;
  for (const b of blobs) {
    const u = await db.get(b.key);
    if (!u) continue;
    let changed = false;
    if (!u.bought_at && !u.reminded && u.remind_at && u.remind_at <= t) {
      u.reminded = true; changed = true;                 // спершу позначаємо — без дублів
      await db.setJSON(b.key, u);
      const r = await send(u.id, T.reminder(), KB.offer(u));
      if (r.ok) reminded++; else u.blocked = true;
    }
    if (u.bought_at && !u.upsold && u.upsell_at && u.upsell_at <= t) {
      u.upsold = true; changed = true;
      await db.setJSON(b.key, u);
      const r = await send(u.id, T.upsell(), KB.upsell(u));
      if (r.ok) { upsold++; u.upsell_status = u.upsell_status || 'offered'; } else u.blocked = true;
    }
    if (changed) await db.setJSON(b.key, u);
  }
  console.log(`tg-cron: нагадувань ${reminded}, апселів ${upsold}, людей ${blobs.length}`);
  return { statusCode: 200, body: JSON.stringify({ reminded, upsold }) };
};
