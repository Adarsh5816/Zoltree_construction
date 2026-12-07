# Zoltree SiteBooks — Deployment & Operations Guide

---

## 1. Prerequisites
- Docker Engine `24+` & Docker Compose `v2+` (for containerized production/staging)
- Node.js `22+` / `24+` and `npm` `10+` (for local development)
- **PostgreSQL `16`** — either self-hosted via Docker Compose OR **managed PostgreSQL via Supabase** / AWS RDS / Neon (recommended for managed backups & PITR)
- MinIO, AWS S3, or Supabase S3-compatible private bucket
- Telegram Bot Token from `@BotFather` (optional for local non-Telegram flows; required for Telegram bot)

---

## 1B. Using Managed Supabase (Recommended for Zero-Data-Loss Durability)

Supabase runs standard **PostgreSQL** under the hood, so every Prisma table, `BigInt` financial ledger column, `CHECK` constraint, `FOR UPDATE` row lock, and anti-deletion trigger works natively on Supabase without changing application code.

1. Create a Supabase project and copy both connection strings from **Project Settings -> Database**:
   - **Transaction Pooler (port `6543`)** -> set `DATABASE_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require"`
   - **Direct Connection (port `5432`)** -> set `DIRECT_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require"`
2. Enable **Daily Backups & Point-in-Time Recovery (PITR)** in Supabase (in addition to SiteBooks' own encrypted `pg_dump` backups to S3).
3. Create a **private** bucket (`zoltree-sitebooks-private`) in Supabase Storage and plug its S3-compatible endpoint/keys into `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`.
4. Run migrations & seed:
   ```bash
   npx --workspace=backend prisma migrate deploy
   npm run prisma:seed
   ```
5. **Architecture Rule:** Keep all financial writes routed through the Zoltree SiteBooks Express API (`backend/`) rather than exposing direct client PostgREST writes, preserving atomic ACID transactions and server-side RBAC/encryption.

---

## 2. Environment Variables (`.env`)

| Variable | Description | Example |
|---|---|---|
| `NODE_ENV` | `development` \| `production` \| `test` | `production` |
| `PORT` | Backend HTTP port | `4000` |
| `APP_URL` | Public HTTPS base URL | `https://sitebooks.zoltree.com` |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://zoltree:...@postgres:5432/sitebooks` |
| `JWT_ACCESS_SECRET` | 32+ char secret for access JWT | `change-me-32-chars-min` |
| `JWT_REFRESH_SECRET` | 32+ char secret for refresh JWT | `change-me-32-chars-min` |
| `ENCRYPTION_KEY` | 64-hex char (32-byte) AES-256-GCM key for bank/UPI PII | `0123...abcdef` |
| `BACKUP_ENCRYPTION_KEY` | Passphrase/key for encrypted `pg_dump` backups | `strong-backup-passphrase` |
| `S3_ENDPOINT` | MinIO / S3 endpoint | `http://minio:9000` |
| `S3_REGION` | Region | `ap-south-1` |
| `S3_BUCKET` | Private bucket name | `zoltree-sitebooks-private` |
| `S3_ACCESS_KEY` | S3 access key | `minioadmin` |
| `S3_SECRET_KEY` | S3 secret key | `minioadmin` |
| `TELEGRAM_BOT_TOKEN` | Telegram Bot API token | `123456:ABC...` |
| `TELEGRAM_WEBHOOK_SECRET` | Random secret sent by Telegram header | `tg-secret-token` |
| `TELEGRAM_MODE` | `webhook` \| `polling` \| `disabled` | `webhook` |
| `BACKUP_RETENTION_DAYS` | Days to retain encrypted DB backups | `30` |

---

## 3. Running with Docker Compose

```bash
cp .env.example .env
# Edit secrets in .env
docker compose up -d --build
docker compose exec app npx prisma migrate deploy
```

Services started:
- `postgres` (`5432` internal)
- `minio` (`9000` internal, auto-creates private bucket `zoltree-sitebooks-private`)
- `app` (`4000` — serves REST API + built React PWA + Playwright PDF renderer)
- `worker` (background reminder scheduler + overdue invoice check + daily encrypted DB backup)
- `proxy` (Caddy/Nginx reverse proxy on `80`/`443`)

---

## 4. Automated Encrypted Backups & Recovery

### Automated Backup (`scripts/backup-db.sh`)
1. Runs `pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL"`.
2. Encrypts stream with AES-256-CBC PBKDF2 (`openssl enc -aes-256-cbc -pbkdf2 -salt`).
3. Generates `.sha256` checksum manifest.
4. Uploads encrypted `.dump.enc` + `.sha256` to S3 backup prefix (`backups/YYYY/MM/DD/`) or local `/backups` volume.
5. Prunes backups older than `BACKUP_RETENTION_DAYS`.

### Database Recovery (`scripts/restore-db.sh <encrypted-dump-path> <target-database-url>`)
1. Verifies `.sha256` checksum.
2. Decrypts dump using `BACKUP_ENCRYPTION_KEY`.
3. Runs `pg_restore --clean --if-exists --no-owner --dbname="$TARGET_DATABASE_URL"`.
4. Runs `npx prisma migrate status` and integrity row-count verification.
