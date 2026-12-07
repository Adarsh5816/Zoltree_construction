# Zoltree SiteBooks — Phased Implementation Plan

Each phase ends with automated test execution, financial invariant verification, documentation sync, completed feature list, known limitations, and manual verification steps.

---

## Phase 1: SaaS Foundation, Auth & Organization Management
- Monorepo setup (`backend/`, `frontend/`, `packages/shared/`, `docker-compose.yml`).
- Full Prisma PostgreSQL schema (`37` tables, indexes, constraints) + initial migration + seed script.
- Auth service (company registration, login, rotating JWT refresh cookies, RBAC, tenant isolation middleware, project guard, AES-256-GCM field encryption helper).
- Organization settings API + logo upload + currency/timezone + worker categories + Super-Admin portal APIs.
- Frontend shell: Zoltree Dark Navy + Green-to-Teal theme, official logo mount slot, PWA manifest, responsive sidebar & mobile bottom navigation, Login/Register/Settings/Super-Admin pages.

## Phase 2: Project Management & Worker Directory
- Project CRUD, owner details, budgets, project members, browser GPS location capture + Google Maps / Telegram / WhatsApp share links.
- Worker master directory (`WRK-XXXX` generator), multi-project assignment, effective-dated wage rates, opening balances, bank/UPI encryption & masking.
- 10-tab Project shell & Worker Directory + Worker Profile pages.

## Phase 3: Weekly Site Calendar & Multi-Select Individual Attendance
- Weekly & monthly project calendar API & UI (headcount, labour ₹, purchase ₹, missing indicator, Holiday / No-Work day).
- Daily site log drawer/page (work description, site photos, quick actions).
- Mode A Multi-select individual attendance (Select All, Copy Previous Day, search/filters, Full/Half/Hourly/Custom, OT/allowances, cross-project conflict check & exception flow).
- Mode B Group labour expense entry.

## Phase 4: Wage Calculation, Worker Ledger, Payments & Allocations
- Pure `WageCalculator` (`BigInt` minor units, half-up rounding).
- Worker ledger service (opening + accruals + adjustments - settlements = outstanding; separate advances).
- Worker payment preview & atomic settlement/advance/FIFO/multi-project allocation + PDF receipts + downloadable worker statement.

## Phase 5: Purchases, Project Accounts & Vendors
- Vendors CRUD, itemized & quick purchase entry, immediate/partial/unpaid status, private S3 receipt attachments.
- Vendor payment allocation settling existing `expenses` without double counting.
- Customer advances + Project Accounts ledger (incurred vs. cash outflow, payables, cash balance).

## Phase 6: Company & Project Dashboards
- Date preset & timezone (`Asia/Kolkata`) boundary engine (`Today`, `Daily`, `Weekly`, `Monthly`, `Quarterly`, `Yearly`, `Custom`).
- Consolidated Company Dashboard & Project Dashboard with all KPIs + 7 Recharts visualizations.

## Phase 7: Invoices, PDF & Excel Reports
- Invoice builder pulling unbilled eligible sources (`invoice_expense_links` uniqueness), editable draft lines, markup/service charge/discount/GST/advance allocation, immutable issued snapshot, Playwright branded PDF, customer invoice payments, overdue status.
- 20 PDF (Playwright) & Excel (ExcelJS) reports with full filtering.

## Phase 8: Complete Telegram Integration
- `grammY` bot module: webhook secret verification, single-use pairing code `/link`, `telegram_sessions` FSM, `processed_telegram_updates` idempotency.
- All workflows: Main Menu, Attendance (multi-select, pagination, search, Select All, Copy Previous Day, OT/half-day overrides, conflict validation), Group Labour, Purchases (with photo receipts), Worker Payment & Advance, Worker Balance & Statement, Register Worker, Pending Wages, Daily/Weekly Summaries, Project Accounts, Site Location, View Invoices.

## Phase 9: Automated Notifications, Security & Comprehensive Testing
- Background worker: scheduled reminders (skipping Holiday/No-Work days), owner daily/weekly Telegram digests, budget threshold alerts, overdue invoice scanner.
- Security hardening: rate limiters, Helmet, file magic-byte checks, audit log completeness.
- Full unit, integration (concurrency, tenant isolation, all 27 mandatory scenarios), and Playwright E2E test suite.

## Phase 10: Production Deployment & Acceptance Verification
- Production `Dockerfile` (multi-stage with Playwright Chromium), `docker-compose.yml` (Caddy/Nginx + App + Worker + Postgres + MinIO), automated encrypted `pg_dump` backup & restore scripts (`scripts/backup-db.sh`, `scripts/restore-db.sh`).
- Final acceptance walkthrough against Section 23 criteria.
