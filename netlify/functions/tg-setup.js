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
    body: (good ? '✅ Бот підключено: ' + url : '❌ Помилка: ' + (steps.webhook.description || 'див. логи функції')) + '\n\n' + JSON.stringify(steps.info.result || {}, null, 2)
  };
};
