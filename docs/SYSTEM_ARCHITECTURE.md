# Zoltree SiteBooks — System Architecture

**Product:** Zoltree SiteBooks (`ABSORB AND UPGRADE`)  
**Architecture Style:** Modular Monolith (TypeScript Full-Stack)

---

## 1. High-Level Architecture Overview

Zoltree SiteBooks uses a **modular monolithic backend** written in Node.js + Express + TypeScript with Prisma ORM over PostgreSQL, paired with a React + TypeScript + Tailwind + shadcn/ui Progressive Web App frontend. Both the Web App and the Telegram Bot (`grammY`) invoke the exact same domain service layer, ensuring uniform validation, RBAC, tenant isolation, and transactional financial rules.

```mermaid
flowchart TB
    subgraph Clients["Client Channels"]
        WEB["Web / PWA Client<br/>(React + TS + Tailwind + shadcn/ui + Recharts)"]
        TG["Telegram Users<br/>(Supervisors / Owners)"]
    end

    subgraph Edge["Ingress & Security Layer"]
        PROXY["Reverse Proxy / TLS<br/>(Nginx / Caddy)"]
        TG_API["Telegram Bot API"]
    end

    subgraph Backend["Zoltree SiteBooks Modular Monolith (Node.js + Express + TS)"]
        AUTH_MW["Auth, RBAC, Tenant & Project Guard Middleware"]
        REST["REST API Controllers (/api/v1)"]
        TG_BOT["Telegram Bot Module (grammY)<br/>Webhook + Session FSM + Idempotency"]

        subgraph Domain["Domain Services (Shared Business & Financial Core)"]
            SVC_TENANT["Tenant & Auth Service"]
            SVC_PROJ["Project & Site Log Service"]
            SVC_WORKER["Worker & Rate History Service"]
            SVC_ATT["Attendance & Conflict Service"]
            SVC_WAGE["Wage Calculation Engine"]
            SVC_PAY["Worker Payment & Allocation Service"]
            SVC_EXP["Purchase & Vendor Payment Service"]
            SVC_INV["Invoice & Billing Service"]
            SVC_ACC["Project Accounting & Dashboard Service"]
            SVC_RPT["Reporting Service (Playwright PDF + ExcelJS)"]
            SVC_NOTIFY["Notification & Reminder Service"]
        end

        JOBS["Background Job Scheduler & Worker<br/>(Reminders, Overdue Scans, PDF/Export, Backups)"]
    end

    subgraph Data["Data & Infrastructure"]
        PG[("PostgreSQL 16<br/>(ACID Transactions, Row Locks)")]
        S3[("S3-Compatible Storage<br/>(MinIO / AWS S3 - Private Buckets)")]
        BK[("Encrypted Backup Vault<br/>(pg_dump + age/openssl AES-256)")]
    end

    WEB -->|HTTPS REST + Cookies| PROXY
    TG <-->|HTTPS| TG_API
    TG_API -->|Webhook + X-Telegram-Bot-Api-Secret-Token| PROXY
    PROXY --> REST
    PROXY --> TG_BOT

    REST --> AUTH_MW --> Domain
    TG_BOT -->|Pairing & Tenant Context| Domain
    JOBS --> Domain

    Domain --> PG
    SVC_RPT --> S3
    Domain --> S3
    JOBS --> BK
```

---

## 2. Backend Module Boundaries

```text
backend/
├── src/
│   ├── config/              # Env validation (Zod), logger, timezone/currency helpers
│   ├── infrastructure/      # Prisma client, S3 client, Playwright pool, crypto, rate limiters
│   ├── middleware/          # Auth (JWT), tenant isolation, RBAC, project guard, audit context, error handler
│   ├── modules/
│   │   ├── auth/            # Registration, login, refresh rotation, pairing codes, password reset
│   │   ├── admin/           # Zoltree Super-Admin portal APIs (orgs, subscriptions, health)
│   │   ├── organizations/   # Org settings, logo, currency/timezone, members, roles, categories
│   │   ├── projects/        # Projects, project members, GPS location, daily site logs, budgets
│   │   ├── workers/         # Worker master, rate history, opening balances, adjustments, statements
│   │   ├── attendance/      # Multi-select attendance, cross-project conflict check, group labour
│   │   ├── wages/           # Pure Wage Calculation Engine + wage accruals ledger
│   │   ├── worker-payments/ # Settlements, advances, FIFO/project allocations, receipts
│   │   ├── purchases/       # Vendors, itemized/quick expenses, vendor payments & allocations
│   │   ├── accounts/        # Project accounts, customer advances, cashflow ledger
│   │   ├── invoices/        # Draft generation from eligible expenses, markup/GST, snapshots, PDF
│   │   ├── dashboards/      # Company & project KPIs, Recharts time-series, reporting date logic
│   │   ├── reports/         # 20 PDF (Playwright) & Excel (ExcelJS) generators
│   │   ├── attachments/     # Presigned/proxied private upload & download with MIME/size validation
│   │   ├── telegram/        # grammY bot, webhook/polling adapter, FSM scenes, keyboards, idempotency
│   │   └── notifications/   # Scheduled reminders, in-app alerts, Telegram digests
│   └── jobs/                # In-process/worker cron runner (reminders, invoice overdue, DB backup)
```

---

## 3. Request Lifecycle & Context Isolation

Every authenticated request resolves an immutable `RequestContext`:

```typescript
interface RequestContext {
  userId: string;
  organizationId: string | null; // null only for platform super-admin endpoints
  orgRole: OrgRole | null;
  isPlatformAdmin: boolean;
  assignedProjectIds: string[] | 'ALL'; // 'ALL' for OWNER / ACCOUNTANT / ORG_ADMIN; scoped list for SUPERVISOR / CLIENT
  timezone: string; // e.g. 'Asia/Kolkata'
  currency: string; // e.g. 'INR'
}
```

1. **Authentication:** Validates HTTP-only access token (or Telegram user link -> loads active `organization_members` record).
2. **Tenant Enforcement:** All repository/Prisma queries explicitly include `organizationId: ctx.organizationId`. Cross-tenant resource IDs return `404 Not Found` (preventing ID enumeration) or `403 Forbidden`.
3. **Project Authorization:** Supervisors, Project Managers (when scoped), and Client Users only access projects listed in `project_members` for their `userId` and `organizationId`.
4. **Client Role Sanitization:** Responses for `CLIENT` role pass through explicit DTO projection omitting worker wages, vendor payables, internal markups, and margins.

---

## 4. Background Job & Backup Architecture

- **Scheduler:** Node-based job runner (`node-cron` / DB-backed job queue table `background_jobs` with `FOR UPDATE SKIP LOCKED` to avoid duplicate execution across restarts or multiple replicas).
- **Jobs:**
  - `daily-attendance-reminder` (configurable org time, e.g., 19:00 `Asia/Kolkata`, skips `NO_WORK` / `HOLIDAY` days)
  - `daily-purchase-reminder` & `missing-site-report-reminder`
  - `owner-daily-summary-telegram`
  - `weekly-wage-settlement-digest`
  - `overdue-invoice-scanner` (transitions `ISSUED` / `PARTIALLY_PAID` past `dueDate` to `OVERDUE`)
  - `budget-threshold-monitor` (notifies when `actualCost >= threshold% * estimatedBudget`)
  - `automated-encrypted-db-backup` (runs `pg_dump --format=custom`, encrypts with AES-256-GCM / OpenSSL, uploads to S3 backup bucket/prefix, verifies checksum, prunes per retention policy)

---

## 5. Frontend Architecture (PWA)

```text
frontend/
├── public/
│   ├── brand/               # Official Zoltree logo asset slot (never replaced/redesigned)
│   ├── manifest.webmanifest # PWA manifest
│   └── sw.js                # Service Worker (app shell caching)
├── src/
│   ├── app/                 # Router, AuthProvider, ThemeProvider, QueryClient
│   ├── components/
│   │   ├── ui/              # shadcn/ui primitives (Button, Card, Dialog, Sheet, Table, Tabs...)
│   │   ├── brand/           # ZoltreeLogo, BrandHeader, MobileBottomNav
│   │   ├── charts/          # Recharts wrappers with Zoltree Navy/Teal/Green palette
│   │   └── shared/          # MoneyDisplay, DateRangeBar, WorkerMultiSelect, GpsCaptureCard
│   ├── features/
│   │   ├── auth/
│   │   ├── dashboard/
│   │   ├── projects/        # All 10 project tabs
│   │   ├── workers/         # Directory, profile, ledger, statement
│   │   ├── attendance/      # Weekly/monthly calendar + Mode A multi-select + Mode B group
│   │   ├── payments/        # Worker payments, advances, settlements
│   │   ├── purchases/       # Itemized/quick purchases, vendors, vendor payments
│   │   ├── accounts/        # Project accounts & customer advances
│   │   ├── invoices/        # Builder, expense selector, preview, PDF
│   │   ├── reports/         # 20 reports UI + filters + PDF/Excel triggers
│   │   ├── settings/        # Org profile, logo, currency/tz, Telegram pairing, notifications
│   │   └── admin/           # Zoltree Super-Admin portal
│   └── lib/                 # API client, money formatter (integer minor units), timezone dates
```

---

## 6. Deployment Topology

Single Docker Compose stack for production / staging:
1. `proxy` (Caddy/Nginx with automatic TLS)
2. `app` (Node.js/Express API + static React SPA + Playwright Chromium for PDF)
3. `worker` (Background jobs, reminders, automated encrypted backups — runs same codebase entrypoint `dist/worker.js`)
4. `postgres` (PostgreSQL 16 with persistent volume)
5. `minio` (S3-compatible object storage with persistent volume, swappable to AWS S3/R2)
