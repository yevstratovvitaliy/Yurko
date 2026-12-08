// Спільна логіка Telegram-бота @askyurko_bot: сховище (Netlify Blobs), виклики API, тексти, клавіатури.
const { env, PRODUCTS } = require('./_lib');

// ---------- Сховище ----------
// Ключі: u/<telegram id> — людина; o/<orderReference> — звʼязок оплати з людиною.
let memory = null; // для локальних тестів: BOT_STORE=memory
function store(event) {
  if (env('BOT_STORE') === 'memory') {
    memory = memory || new Map();
    return {
      get: async (k) => (memory.has(k) ? JSON.parse(memory.get(k)) : null),
      setJSON: async (k, v) => { memory.set(k, JSON.stringify(v)); },
      list: async ({ prefix }) => ({ blobs: [...memory.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })) })
    };
  }
  // Звичайна (eventual) узгодженість: режим 'strong' у функціях Lambda-формату не підтримується
  // і валив кожен запит. Збій сховища не повинен зупиняти відповідь людині — тому все в try/catch.
  let s = null;
  try {
    const { getStore, connectLambda } = require('@netlify/blobs');
    if (event && event.blobs) connectLambda(event);
    s = getStore('bot');
  } catch (e) { console.error('BLOBS INIT', e.message); }
  const safe = (fn, fallback) => async (...a) => {
    if (!s) return fallback;
    try { return await fn(...a); } catch (e) { console.error('BLOBS', e.message); return fallback; }
  };
  return {
    get: safe((k) => s.get(k, { type: 'json' }), null),
    setJSON: safe((k, v) => s.setJSON(k, v), undefined),
    list: safe((o) => s.list(o), { blobs: [] }),
    ok: () => !!s
  };
}

// ---------- Telegram API ----------
async function tg(method, payload) {
  const tok = env('TG_BOT_TOKEN');
  if (!tok) { console.error('TG_BOT_TOKEN не задано'); return { ok: false }; }
  if (env('BOT_DRY_RUN')) { (global.__tgCalls = global.__tgCalls || []).push({ method, payload }); return { ok: true, result: {} }; }
  try {
    const r = await fetch(`https://api.telegram.org/bot${tok}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) console.error('TG', method, j.description);
    return j;
  } catch (e) { console.error('TG', method, e.message); return { ok: false }; }
}
const send = (chat_id, text, buttons) => tg('sendMessage', {
  chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true,
  reply_markup: buttons ? { inline_keyboard: buttons } : undefined
});

// ---------- Посилання і ціна ----------
// Посилання з бота завжди ведуть на основний домен. SITE_URL не беремо: він потрібен для WayForPay
// і може тимчасово вказувати на технічну адресу askyurko.netlify.app.
const SITE = () => env('PUBLIC_URL', 'https://askyurko.com.ua').replace(/\/$/, '');
function link(path, user, hash) {
  const q = new URLSearchParams({ tg: String(user.id), utm_source: 'telegram', utm_campaign: user.source || 'direct' });
  return `${SITE()}/${path}?${q}${hash ? '#' + hash : ''}`;
}
const packPrice = () => PRODUCTS['bl-pack'].price;
const promo = () => (packPrice() < 990 ? ' (до 31 грудня, далі 990)' : '');

// ---------- Тексти ----------
const esc = (s) => String(s || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

const SEGMENTS = {
  stop:  { label: '📞 Дзвонять рідним, погрожують', sheet: 'Тиск колекторів',
    tip: 'Почніть із <b>заяви про заборону взаємодії з третіми особами</b>: після неї колектор не має права дзвонити вашим близьким і роботодавцю (ст. 25 Закону «Про споживче кредитування»). Поки дзвонять — тримайте під рукою <b>скрипт із 5 фраз</b>. Якщо погрожують насильством чи розсилають ваші фото — <b>заява до поліції</b>.' },
  suma:  { label: '💸 Сума роздута в рази', sheet: 'Роздута сума',
    tip: 'Спершу <b>запит до кредитора</b>: договір, докази видачі грошей і розрахунок. Потім <b>вимога про перерахунок</b>: пеня і штрафи за прострочення з 24.02.2022 підлягають списанню (п. 18 Прикінцевих положень ЦК), а проценти після закінчення строку кредиту не нараховуються.' },
  sud:   { label: '⚖️ Подали до суду', sheet: 'Суд',
    tip: 'Головне — <b>відзив на позов</b> у строк, указаний в ухвалі суду (зазвичай 15 днів з дня вручення). Без відзиву суд, найімовірніше, стягне всю суму разом із витратами МФО на адвоката. Подається через «Електронний суд», їхати нікуди не треба.' },
  arest: { label: '🔒 Арештували картку', sheet: 'Арешт',
    tip: 'Потрібна <b>заява виконавцю про визначення рахунку для витрат</b>. На час воєнного стану з одного рахунку можна витрачати до двох мінімальних зарплат на місяць — у 2026 році це 17 294 грн.' },
  vijsk: { label: '🎖 Я або чоловік (дружина) служу', sheet: 'Військовий',
    tip: 'Військовослужбовцям під час служби не нараховують проценти, пеню і штрафи за кредитами (п. 15 ст. 14 Закону про соцзахист військовослужбовців). Пакет «Сам» для військових іде <b>бонусом</b> у «Борглесс», а безкоштовний розрахунок зайвих нарахувань — на головній сторінці сайту.' }
};

const T = {
  welcome: (u) =>
    `Вітаю${u.first_name ? ', ' + esc(u.first_name) : ''}! Це <b>Юрко</b> — юридичні шаблони для тих, кого тиснуть МФО і колектори.\n\n` +
    `Більшість таких проблем вирішує правильна заява, подана вчасно. У пакеті <b>«Борглесс»</b> — 10 готових документів: від заборони дзвінків рідним до відзиву в суді, з інструкцією.\n\n` +
    `<b>Що у вас зараз?</b> Підкажу, з чого почати.`,
  afterSegment: (seg) => `${seg.tip}\n\nУсі ці документи є в пакеті <b>«Борглесс» за ${packPrice()} грн</b>${promo()}. Окремо вони коштують 2 990 грн. Файли приходять на e-mail одразу після оплати.`,
  reminder: () =>
    `Нагадую про <b>«Борглесс»</b> 👇\n\nКолектори розраховують, що ви мовчатимете. Закон захищає тих, хто фіксує позицію письмово: відкрили файл → заповнили жовті поля → підписали Дія.Підписом → надіслали.\n\n` +
    `10 документів за ${packPrice()} грн${promo()}.`,
  paid: (name) => `✅ Оплату отримано: <b>${esc(name)}</b>.\n\nПосилання на файли — нижче і на вашому e-mail. Почніть з інструкції: там карта «що відбувається → який документ».`,
  upsell: () =>
    `Минуло три дні, як ви отримали документи. Якщо ситуація виходить за межі шаблонів — кредиторів кілька, подали до суду, вчинено виконавчий напис нотаріуса — може допомогти юрист особисто.\n\n` +
    `Натисніть кнопку нижче, і юрист напише вам сюди протягом робочого дня.`,
  askPrompt: () => 'Напишіть питання одним повідомленням — я передам його юристу, відповідь прийде сюди.',
  asked: () => 'Дякую, передав юристу. Відповідь прийде в цей чат.',
  upsellOk: () => 'Прийнято. Юрист напише вам сюди протягом робочого дня. Щоб прискорити, коротко опишіть ситуацію наступним повідомленням.',
  answer: (text) => `💬 <b>Відповідь юриста:</b>\n\n${esc(text)}`,
  zapyt: () =>
    `⚡ <b>Терміновий адвокатський запит — 1 300 грн</b>\n\n` +
    `Коли договір, розрахунок боргу чи документи про відступлення потрібні швидко — наприклад, до суду. На адвокатський запит МФО чи колектор зобов'язані відповісти не пізніше 5 робочих днів (ст. 24 Закону «Про адвокатуру та адвокатську діяльність»); за великого обсягу документів строк можуть продовжити до 20 робочих днів.\n\n` +
    `Запит надсилає адвокат за договором про правничу допомогу. Натисніть «Замовити», і юрист напише вам тут, щоб узгодити деталі й договір.`,
  zapytOk: () => 'Прийнято ✅ Щоб прискорити, напишіть наступним повідомленням: до кого запит (назва МФО чи колектора), номер і дата договору, що саме потрібно отримати. Юрист відповість тут.'
};

const KB = {
  segments: () => Object.entries(SEGMENTS).map(([k, s]) => [{ text: s.label, callback_data: 'seg:' + k }]),
  offer: (u) => [
    [{ text: `📄 Пакет «Борглесс» — ${packPrice()} грн`, url: link('borgless', u, 'paket') }],
    [{ text: '👀 Подивитися зразки документів', url: link('borgless', u, 'shlyakh') }],
    [{ text: '⚡ Терміновий адвокатський запит', callback_data: 'zapyt' }],
    [{ text: '✍️ Поставити питання юристу', callback_data: 'ask' }]
  ],
  zapyt: () => [[{ text: '⚡ Замовити запит за 1 300 грн', callback_data: 'order:zapyt' }], [{ text: '✍️ Спершу поставити питання', callback_data: 'ask' }]],
  military: (u) => [
    [{ text: '🎖 Розрахунок для військових', url: link('viyskovym', u, 'perevirka') }],
    [{ text: `📄 Пакет «Борглесс» — ${packPrice()} грн`, url: link('borgless', u, 'paket') }]
  ],
  upsell: (u) => [
    [{ text: '🔎 Хочу розбір юриста', callback_data: 'upsell' }],
    [{ text: 'Послуги і ціни', url: link('poslugy', u) }]
  ]
};

module.exports = { store, tg, send, link, esc, SEGMENTS, T, KB };
