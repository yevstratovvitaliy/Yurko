// Вебхук Telegram для @askyurko_bot.
// Telegram надсилає сюди кожне повідомлення; заголовок із секретом перевіряємо, щоб чужі запити не проходили.
const { env, telegram } = require('./_lib');
const { store, tg, send, esc, SEGMENTS, T, KB } = require('./_bot');

const ok = { statusCode: 200, body: 'ok' };
const now = () => Date.now();
const HOUR = 3600e3;

function who(u) {
  return (u.username ? '@' + u.username : esc(u.first_name || '')) + ` (id ${u.id})`;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'POST only' };
  const secret = env('TG_WEBHOOK_SECRET');
  const hdr = (event.headers || {})['x-telegram-bot-api-secret-token'];
  if (!secret || hdr !== secret) return { statusCode: 401, body: 'bad secret' };

  let upd = {};
  let raw = event.body || '';
  if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
  try { upd = JSON.parse(raw || '{}'); } catch (e) { return ok; }
  const db = store(event);
  const adminChat = String(env('TG_CHAT_ID', ''));

  try {
    // ---------- Кнопки ----------
    if (upd.callback_query) {
      const q = upd.callback_query;
      const id = q.from.id;
      const u = (await db.get('u/' + id)) || { id, source: 'direct', started_at: now() };
      Object.assign(u, { username: q.from.username, first_name: q.from.first_name });
      await tg('answerCallbackQuery', { callback_query_id: q.id });

      if (q.data && q.data.startsWith('seg:')) {
        const key = q.data.slice(4), seg = SEGMENTS[key];
        if (seg) {
          u.segment = key;
          await db.setJSON('u/' + id, u);
          await send(id, T.afterSegment(seg), key === 'vijsk' ? KB.military(u) : KB.offer(u));
        }
      } else if (q.data === 'zapyt') {
        await send(id, T.zapyt(), KB.zapyt());
      } else if (q.data === 'order:zapyt') {
        u.zapyt_status = 'ordered';
        u.awaiting_question = true;
        await db.setJSON('u/' + id, u);
        await send(id, T.zapytOk());
        await telegram(`⚡ Замовлення: терміновий адвокатський запит (1 300 грн)\n${who(u)}\nДжерело: ${u.source}`);
      } else if (q.data === 'ask') {
        u.awaiting_question = true;
        await db.setJSON('u/' + id, u);
        await send(id, T.askPrompt());
      } else if (q.data === 'upsell') {
        u.upsell_status = 'interested';
        u.awaiting_question = true;
        await db.setJSON('u/' + id, u);
        await send(id, T.upsellOk());
        await telegram(`🔎 Хоче розбір юриста: ${who(u)}\nТема: ${SEGMENTS[u.segment] ? SEGMENTS[u.segment].sheet : '—'}\nДжерело: ${u.source}`);
      }
      return ok;
    }

    const m = upd.message;
    if (!m || !m.from || !m.chat) return ok;
    const text = (m.text || '').trim();

    // ---------- Чат адміністратора ----------
    if (adminChat && String(m.chat.id) === adminChat) {
      // відповідь людині: «Відповісти» (reply) на переслане повідомлення з міткою #u<id>
      const ref = m.reply_to_message && (m.reply_to_message.text || '').match(/#u(\d+)/);
      if (ref && text) {
        const r = await send(Number(ref[1]), T.answer(text));
        await tg('sendMessage', { chat_id: adminChat, text: r.ok ? '✓ Надіслано' : '✗ Не вдалося надіслати (людина могла заблокувати бота)' });
        return ok;
      }
      if (text === '/stats') {
        const { blobs } = await db.list({ prefix: 'u/' });
        const users = await Promise.all(blobs.map(b => db.get(b.key)));
        const by = {}; let paid = 0, interested = 0;
        users.filter(Boolean).forEach(u => {
          const s = u.source || 'direct';
          by[s] = by[s] || { all: 0, paid: 0 }; by[s].all++;
          if (u.bought_at) { by[s].paid++; paid++; }
          if (u.upsell_status === 'interested') interested++;
        });
        const lines = Object.entries(by).sort((a, b) => b[1].all - a[1].all).map(([s, v]) => `${s}: ${v.all} / оплат ${v.paid}`);
        await tg('sendMessage', { chat_id: adminChat, text: `Людей у боті: ${users.length}\nОплатили: ${paid}\nХочуть розбір: ${interested}\n\nЗа джерелами:\n${lines.join('\n') || '—'}` });
        return ok;
      }
      // інакше — адміністратор тестує бота як звичайний користувач (особистий чат)
    }
    if (m.chat.type !== 'private') return ok;

    const id = m.from.id;
    let u = await db.get('u/' + id);

    // ---------- /start з міткою джерела: t.me/askyurko_bot?start=tiktok1 ----------
    if (text.startsWith('/start')) {
      const source = (text.split(/\s+/)[1] || 'direct').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'direct';
      const fresh = !u;
      u = u || { id, source, started_at: now(), remind_at: now() + HOUR };
      Object.assign(u, { username: m.from.username, first_name: m.from.first_name, last_source: source, awaiting_question: false });
      await db.setJSON('u/' + id, u);
      if (source === 'zapyt') await send(id, T.zapyt(), KB.zapyt());
      else await send(id, T.welcome(u), KB.segments());
      if (fresh) await telegram(`👋 Новий у боті: ${who(u)}, джерело: ${source}`);
      return ok;
    }

    if (!u) { u = { id, source: 'direct', started_at: now(), remind_at: now() + HOUR }; }
    Object.assign(u, { username: m.from.username, first_name: m.from.first_name });

    // ---------- Будь-який інший текст — питання юристу ----------
    if (text || m.photo || m.document) {
      const body = text || m.caption || '(файл або фото)';
      const sent = await telegram(`❓ Питання від ${who(u)} #u${id}\nТема: ${SEGMENTS[u.segment] ? SEGMENTS[u.segment].sheet : '—'} · джерело: ${u.source}${u.bought_at ? ' · купив пакет' : ''}\n\n${body}\n\n↩️ Щоб відповісти, натисніть «Відповісти» на цьому повідомленні.`);
      if ((m.photo || m.document) && adminChat) await tg('forwardMessage', { chat_id: adminChat, from_chat_id: id, message_id: m.message_id });
      u.awaiting_question = false;
      u.questions = (u.questions || 0) + 1;
      await db.setJSON('u/' + id, u);
      await send(id, sent ? T.asked() : 'Не вдалося передати повідомлення. Напишіть, будь ласка, на g.karelina@gmail.com.');
    }
    return ok;
  } catch (e) {
    console.error('tg webhook', e);
    // людина не повинна лишитися без відповіді через нашу помилку
    const chat = (upd.message && upd.message.chat && upd.message.chat.type === 'private' && upd.message.chat.id) || (upd.callback_query && upd.callback_query.from.id);
    if (chat) await send(chat, 'Вибачте, сталася технічна помилка. Спробуйте ще раз за хвилину або напишіть на g.karelina@gmail.com.');
    await telegram('⚠️ Помилка бота: ' + (e && e.message));
    return ok; // Telegram не повинен повторювати те саме оновлення безкінечно
  }
};
