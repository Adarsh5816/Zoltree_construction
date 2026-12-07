import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

for (const candidate of [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../.env')]) {
  if (fs.existsSync(candidate) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(candidate);
    break;
  }
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_URL: z.string().default('http://localhost:5173'),
  API_URL: z.string().default('http://localhost:4000'),
  DATABASE_URL: z
    .string()
    .trim()
    .default('postgresql://zoltree:zoltree_secret@localhost:5432/sitebooks?schema=public'),
  JWT_ACCESS_SECRET: z.string().trim().min(16).default('dev-access-secret-minimum-32-characters-long'),
  JWT_REFRESH_SECRET: z.string().trim().min(16).default('dev-refresh-secret-minimum-32-characters-long'),
  ENCRYPTION_KEY: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/)
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  BACKUP_ENCRYPTION_KEY: z.string().default('zoltree-dev-backup-key-replace-in-prod'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('ap-south-1'),
  S3_BUCKET: z.string().default('zoltree-sitebooks-private'),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z.string().default('true'),
  LOCAL_STORAGE_DIR: z.string().default('./uploads-local'),
  TELEGRAM_MODE: z.enum(['webhook', 'polling', 'disabled']).default('disabled'),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().default('dev-telegram-webhook-secret'),
  ENABLE_BACKGROUND_JOBS: z.string().default('true'),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
  BACKUP_DIR: z.string().default('./backups'),
});

export const env = envSchema.parse(process.env);
