import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { env } from './config/env.js';
import { errorMiddleware } from './infrastructure/errors.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { organizationsRouter } from './modules/organizations/organizations.routes.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { projectsRouter } from './modules/projects/projects.routes.js';
import { workersRouter } from './modules/workers/workers.routes.js';
import { attendanceRouter } from './modules/attendance/attendance.routes.js';
import { workerPaymentsRouter } from './modules/worker-payments/worker-payments.routes.js';
import { purchasesRouter } from './modules/purchases/purchases.routes.js';
import { accountsRouter } from './modules/accounts/accounts.routes.js';
import { invoicesRouter } from './modules/invoices/invoices.routes.js';
import { dashboardsRouter } from './modules/dashboards/dashboards.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { attachmentsRouter } from './modules/attachments/attachments.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { createTelegramBot, createTelegramRouter } from './modules/telegram/telegram.bot.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  const allowedOrigins = env.APP_URL.split(',').map((o) => o.trim()).filter(Boolean);
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '5mb' }));

  const authLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', product: 'Zoltree SiteBooks', tagline: 'ABSORB AND UPGRADE' });
  });

  const bot =
    env.TELEGRAM_MODE !== 'disabled' && env.TELEGRAM_BOT_TOKEN
      ? createTelegramBot(env.TELEGRAM_BOT_TOKEN)
      : null;

  app.use('/api/v1/auth', authLimiter, authRouter);
  app.use('/api/v1/organization', apiLimiter, organizationsRouter);
  app.use('/api/v1/admin', apiLimiter, adminRouter);
  app.use('/api/v1/projects', apiLimiter, projectsRouter);
  app.use('/api/v1/workers', apiLimiter, workersRouter);
  app.use('/api/v1/worker-payments', apiLimiter, workerPaymentsRouter);
  app.use('/api/v1/invoices', apiLimiter, invoicesRouter);
  app.use('/api/v1/dashboard', apiLimiter, dashboardsRouter);
  app.use('/api/v1/reports', apiLimiter, reportsRouter);
  app.use('/api/v1/attachments', apiLimiter, attachmentsRouter);
  app.use('/api/v1/notifications', apiLimiter, notificationsRouter);
  app.use('/api/v1/telegram', createTelegramRouter(bot));
  // Shared project-nested & general routes
  app.use('/api/v1', apiLimiter, attendanceRouter);
  app.use('/api/v1', apiLimiter, purchasesRouter);
  app.use('/api/v1', apiLimiter, accountsRouter);

  // Serve built frontend SPA in production if present (supports both root /app cwd and backend/ cwd)
  const frontendDistCandidates = [
    path.resolve(process.cwd(), 'frontend/dist'),
    path.resolve(process.cwd(), '../frontend/dist'),
  ];
  const frontendDist = frontendDistCandidates.find((p) => fs.existsSync(p));
  if (frontendDist) {
    app.use(express.static(frontendDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  app.use(errorMiddleware);
  return { app, bot };
}
