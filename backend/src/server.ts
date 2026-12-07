import { env } from './config/env.js';
import { createApp } from './app.js';
import { prisma } from './infrastructure/prisma.js';
import { startBackgroundScheduler } from './jobs/scheduler.js';

const { app, bot } = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`Zoltree SiteBooks API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

if (bot && env.TELEGRAM_MODE === 'polling') {
  bot.start({
    onStart: () => console.log('Telegram bot started in polling mode'),
  });
}

if (env.NODE_ENV !== 'test') {
  startBackgroundScheduler(bot);
}

async function shutdown() {
  console.log('Shutting down gracefully...');
  if (bot) await bot.stop().catch(() => undefined);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
