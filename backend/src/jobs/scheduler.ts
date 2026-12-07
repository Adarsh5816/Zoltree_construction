import cron from 'node-cron';
import { Bot } from 'grammy';
import { env } from '../config/env.js';
import { runEncryptedDatabaseBackup } from '../infrastructure/backup.js';
import { notificationsService } from '../modules/notifications/notifications.service.js';

export function startBackgroundScheduler(bot: Bot | null): void {
  if (env.ENABLE_BACKGROUND_JOBS !== 'true') return;

  const sendTelegram = bot
    ? async (chatId: bigint, text: string) => {
        await bot.api.sendMessage(Number(chatId), text, { parse_mode: 'Markdown' });
      }
    : undefined;

  // Hourly reminder, overdue invoice & budget check
  cron.schedule('5 * * * *', async () => {
    try {
      await notificationsService.runScheduledChecks(sendTelegram);
    } catch (err) {
      console.error('[Scheduler] Notification check failed:', err);
    }
  });

  // Daily encrypted database backup at 02:15 UTC + S3 upload + backup_records tracking
  cron.schedule('15 2 * * *', async () => {
    try {
      const res = await runEncryptedDatabaseBackup();
      console.log(`[Scheduler] Encrypted database backup verified: ${res.fileName} (${res.sizeBytes} bytes)`);
    } catch (err) {
      console.error('[Scheduler] Backup job failed:', err);
    }
  });
}
