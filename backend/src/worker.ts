import { env } from './config/env.js';
import { createTelegramBot } from './modules/telegram/telegram.bot.js';
import { startBackgroundScheduler } from './jobs/scheduler.js';
import { notificationsService } from './modules/notifications/notifications.service.js';

console.log('Zoltree SiteBooks Background Worker starting...');

const bot =
  env.TELEGRAM_MODE !== 'disabled' && env.TELEGRAM_BOT_TOKEN
    ? createTelegramBot(env.TELEGRAM_BOT_TOKEN)
    : null;

startBackgroundScheduler(bot);

// Initial startup pass
notificationsService
  .runScheduledChecks(
    bot
      ? async (chatId, text) => {
          await bot.api.sendMessage(Number(chatId), text, { parse_mode: 'Markdown' });
        }
      : undefined
  )
  .then((res) => console.log(`[Worker] Startup notification scan created ${res.created} alerts`))
  .catch((err) => console.error('[Worker] Startup scan error:', err));
