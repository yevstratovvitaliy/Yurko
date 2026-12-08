// Одноразове підключення бота: відкрити в браузері
//   https://askyurko.com.ua/.netlify/functions/tg-setup?key=<TG_WEBHOOK_SECRET>
// Реєструє вебхук, меню команд і опис бота. Повторний виклик безпечний.
const { env } = require('./_lib');
const { tg } = require('./_bot');

exports.handler = async (event) => {
  const key = (event.queryStringParameters || {}).key;
  const secret = env('TG_WEBHOOK_SECRET');
  if (!secret || key !== secret) return { statusCode: 401, body: 'Невірний ключ' };
  if (!env('TG_BOT_TOKEN') || !env('SITE_URL')) return { statusCode: 503, body: 'Задайте TG_BOT_TOKEN і SITE_URL у Netlify' };

  const text = (code, msg) => ({ statusCode: code, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: msg });

  // 1) Формат секрету: Telegram приймає лише A-Z a-z 0-9 _ - (1–256 символів)
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
    return text(400, '❌ TG_WEBHOOK_SECRET містить недозволені символи.\n\nМожна лише латинські літери, цифри, _ і -. Без дужок, зірочок, пробілів і кирилиці.\nЗмініть значення в Netlify (Environment variables), зробіть Trigger deploy і відкрийте це посилання з новим ключем.');
  }
  // 2) Токен бота: перевіряємо до будь-яких змін
  const me = await tg('getMe', {});
  if (!me.ok) {
    return text(400, '❌ Telegram не прийняв TG_BOT_TOKEN (' + (me.description || 'немає відповіді') + ').\n\nВізьміть токен у @BotFather: /mybots → ваш бот → API Token. Скопіюйте повністю (вигляд 1234567890:AA...), без пробілів і лапок, вставте в Netlify у TG_BOT_TOKEN, зробіть Trigger deploy і відкрийте це посилання ще раз.');
  }

  // Діагностика без змін: ?key=...&check=1 — стан вебхука, остання помилка Telegram, тест сховища
  if ((event.queryStringParameters || {}).check) {
    const info = await tg('getWebhookInfo', {});
    const db = require('./_bot').store(event);
    const probe = { at: Date.now() };
    await db.setJSON('diag/probe', probe);
    const back = await db.get('diag/probe');
    const r = info.result || {};
    return text(200, [
      `Бот: @${me.result.username}`,
      `Вебхук: ${r.url || '— не встановлено'}`,
      `Очікують доставки: ${r.pending_update_count || 0}`,
      `Остання помилка Telegram: ${r.last_error_message ? r.last_error_message + ' (' + new Date(r.last_error_date * 1000).toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' }) + ')' : 'немає'}`,
      `Сховище бота: ${db.ok() && back && back.at === probe.at ? 'працює' : 'НЕ ПРАЦЮЄ — див. логи функції tg-setup'}`,
      `Адмін-чат (TG_CHAT_ID): ${env('TG_CHAT_ID') ? 'задано' : 'НЕ ЗАДАНО — питання клієнтів нікуди не прийдуть'}`
    ].join('\n'));
  }

  const url = `${env('SITE_URL')}/.netlify/functions/tg`;
  const steps = {
    webhook: await tg('setWebhook', { url, secret_token: secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: false }),
    commands: await tg('setMyCommands', { commands: [{ command: 'start', description: 'Почати: що робити з боргом' }] }),
    description: await tg('setMyDescription', { description: 'Юрко — юридичні шаблони для тих, кого тиснуть МФО і колектори. Підкажу, з чого почати, і передам питання юристу.' }),
    short: await tg('setMyShortDescription', { short_description: 'Шаблони проти тиску МФО і колекторів' }),
    info: await tg('getWebhookInfo', {})
  };
  const good = steps.webhook.ok;
  return {
    statusCode: good ? 200 : 500,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: (good ? `✅ Бот @${me.result.username} підключено: ${url}\n\nНапишіть боту /start test, щоб перевірити.` : '❌ Telegram не прийняв налаштування вебхука: ' + (steps.webhook.description || 'див. логи функції')) + '\n\n' + JSON.stringify(steps.info.result || {}, null, 2)
  };
};
