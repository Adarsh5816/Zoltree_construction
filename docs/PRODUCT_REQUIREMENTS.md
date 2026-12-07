# Zoltree SiteBooks — Product Requirements Document (PRD)

**Product Name:** Zoltree SiteBooks  
**Brand Tagline:** ABSORB AND UPGRADE  
**Document Version:** 1.0  
**Last Updated:** 2026-12-07  

---

## 1. Executive Summary

Zoltree SiteBooks is a multi-tenant SaaS platform engineered for construction contractors, civil engineers, project managers, site supervisors, and construction accountants. It unifies site-level daily labour attendance, wage accrual, worker advances, wage settlements, purchase & vendor payables, project cash accounting, client billing/invoicing, automated notifications, and Telegram-based field data entry into a single financially consistent system.

The system eliminates spreadsheet drift and manual wage recalculation by directly coupling approved daily attendance records to immutable wage accruals, worker payable ledgers, project labour expenses, and invoiceable cost pools.

---

## 2. Target Personas & User Roles

| Role | Scope | Primary Responsibilities |
|---|---|---|
| **Zoltree Platform Administrator** | Platform-wide (Super Admin) | Manage tenant organizations, subscription plans, feature flags, platform health, backup verification, audit overview (without unauthorized inspection of private operational records). |
| **Company Owner** | Organization-wide | Full control over organization settings, logo/branding, currency/timezone, all projects, workers, approvals, payroll settlements, invoices, reports, and team roles. |
| **Project Manager** | Organization / Assigned Projects | Create/manage projects, assign supervisors & workers, approve attendance exceptions, review budgets, issue invoices, monitor project margins and accounts. |
| **Site Supervisor** | Assigned Projects Only | Mobile-first daily operations: capture GPS site location, mark individual/group attendance (web or Telegram), log purchases with receipt photos, log daily site work & photos. Cannot alter historical settled wages or view restricted org-wide owner financials unless permitted. |
| **Accountant** | Organization-wide (Financials) | Record worker wage settlements & advances, vendor payments, customer advances, invoice generation & payment recording, GST/markup configuration, PDF/Excel financial reports. |
| **Client User (Optional)** | Assigned Project(s) Read-Only | View site progress logs, approved site photos, project milestones, and issued client invoices/payments. Strictly isolated from internal worker wage rates, vendor costs, and profit margins. |

---

## 3. Core Functional Scope

### 3.1 Multi-Tenant SaaS Foundation
- Company self-registration & onboarding wizard (creates Organization + Company Owner + default worker categories + subscription record).
- Organization profile: legal name, GSTIN/tax ID, official company logo, invoice bank details, invoice prefix/terms, default currency (`INR` default), default timezone (`Asia/Kolkata` default).
- Role-Based Access Control (RBAC) + Project-level membership guards (`project_members`).
- Subscription-ready architecture (plan tier, seat/project limits, billing status, trial/active/suspended lifecycle).
- Zoltree Super-Admin Portal for platform administrators.
- Brand asset rule: Official Zoltree logo mounted as provided (`ABSORB AND UPGRADE`), never redesigned or replaced by generic UI icons.

### 3.2 Consolidated Company & Project Dashboards
- **Date Filters:** Today, Daily, Weekly, Monthly, Quarterly, Yearly, Custom Date Range (evaluated in organization timezone, e.g., `Asia/Kolkata`).
- **Period-Based KPIs (respect selected filter):** Total project expenses, total labour expenses, total purchase expenses, total worker-days, total wages earned, total wages paid, total invoiced, payments received, missing daily updates.
- **Point-in-Time KPIs (clearly labelled "As of <reporting end date>"):** Active projects, completed projects, registered workers, active workers, workers present today, outstanding wages, worker advances, vendor outstanding payments, customer advances, outstanding invoices, project cash balances, budget utilization.
- **Charts (Recharts):**
  1. Daily expenses trend
  2. Daily workforce headcount
  3. Labour vs. purchase expenses breakdown
  4. Weekly wages earned vs. paid
  5. Project-wise expenses comparison
  6. Monthly income vs. cash outflow
  7. Budget vs. actual costs

### 3.3 Project & Site Management
- Full project lifecycle: Planning, Active, On Hold, Completed, Archived.
- Fields: name, reference number (unique per org), project type, start date, expected completion date, status, estimated budget, contract amount, billing method (`FIXED_PRICE`, `COST_PLUS`, `ITEM_RATE`, `MILESTONE`), assigned manager, assigned supervisors, description, owner details (name, phone, email, address).
- **Browser GPS Location Capture:** Uses Geolocation API with explicit user permission; captures latitude, longitude, accuracy (meters), timestamp, captured-by user, and generated Google Maps link. One-click open in Google Maps and share via Telegram / WhatsApp.
- **Project Tabs:** Overview, Weekly Calendar, Labour Attendance, Workers, Purchases, Accounts, Invoices, Documents, Site Progress, Location.

### 3.4 Individual Labour Master Directory
- Single company-wide worker master record per person; worker can be assigned to multiple projects (`project_workers`).
- Auto-generated human-readable Worker ID (`WRK-0001`, etc., unique per organization).
- Categories: Mason, Helper, Carpenter, Electrician, Plumber, Painter, General Labour, plus custom organization categories.
- Fields: full name, category, mobile number, daily wage, optional overtime hourly rate, address, optional profile photo, joining date, employment status (`ACTIVE`, `INACTIVE`, `ON_HOLD`), assigned projects, optional bank details (encrypted at rest), optional UPI ID, optional opening wage balance, notes.
- Wage rate history (`worker_wage_rates`) with effective dates; updates never alter historical attendance wage accruals.
- Worker profile & statement: distinct working dates, total attendance units, total hours, earned wages, overtime earnings, payments received, outstanding wages, advances, project-wise earnings, date-wise attendance, payment history, rate history, opening balance & adjustments, downloadable PDF/Excel statement.

### 3.5 Site-Wise Weekly & Monthly Attendance Calendar
- Weekly calendar inside every project (prev/next week + monthly toggle).
- Each day cell displays: workers present count, labour expense, purchase expense, total daily expense, attendance status, missing update indicator, holiday/no-work status.
- Clicking any date opens the Daily Site Record drawer/page with workers present, units, wages, overtime, total labour cost, purchases, payments, work description, site photos, notes, and quick actions (Add/Edit Attendance, Add Purchase, Record Payment, Upload Photo, Mark Holiday, Mark No Work).

### 3.6 Multi-Select Individual Attendance & Group Labour (Modes A & B)
- **Mode A (Primary — Individual Attendance):**
  - Multi-select from project-assigned workers or company-wide directory; Select All, Clear, Search, Category filter, Project filter, Copy Previous Day, Recently Selected.
  - Types: Full Day (`1.0`), Half Day (`0.5`), Hourly (units derived from hours/standard workday), Absent (`0.0`), Custom units (with role permission).
  - Optional overtime hours, overtime rate override, special wage adjustment, allowances, notes.
  - Confirmation summary before atomic save.
  - Cross-project validation: allows two half-days across two sites (`sum <= 1.0` day); blocks `> 1.0` day across projects by default unless an authorized manager/owner records an exception with mandatory justification and audit log.
  - Prevents duplicate entries for `(worker, project, date, work_segment)`.
- **Mode B (Anonymous / Subcontracted Group Labour):**
  - Records category, headcount, daily rate or total amount without individual worker balances.
  - Kept strictly separate from individual wage accruals; never creates fictitious worker payable balances.

### 3.7 Wage Calculation Engine, Worker Payments & Advances
- Pure backend fixed-precision integer minor-unit calculation (`BigInt` paise/cents).
- `Base Wage = round(rateMinor * units)`.
- `Total Wage = Base Wage + Overtime + Allowances + Approved Adjustments`.
- `Outstanding Wages = Opening Balance + Approved Earned Wages + Net Adjustments - Confirmed Wage Settlement Payments`.
- Worker payments support: Wage Settlement, Advance, Authorized Adjustment, Refund/Reversal.
- Allocation options: single project, split across multiple projects, oldest unpaid wages first (FIFO), or advance.
- Pre-confirmation summary shows earned, paid, outstanding, proposed payment, remaining balance.
- Recording payment reduces payable balance and increases cash outflow; **never** creates a second project labour expense.
- Downloadable payment receipts (PDF) and weekly/monthly settlement reports.

### 3.8 Purchases, Vendors & Project Accounts
- Purchase entries: full itemized entry (multiple items in one submission) or quick entry (item + amount), vendor, category, receipt attachment, payment status (`PAID`, `PARTIALLY_PAID`, `UNPAID`), payment method.
- Vendor payments settle existing purchase liabilities (`payment_allocations` -> `expenses`) without duplicating purchase expenses.
- Project Accounts track incurred expenses vs. actual cash payments, customer advances, customer invoice receipts, labour payables, vendor payables, project cash balance, worker advances, and refunds/adjustments.

### 3.9 Invoice Management
- Select project & billing period -> auto-fetch unbilled eligible individual wages, group labour expenses, purchase expenses, and other expenses.
- Track `invoice_expense_links` to prevent double billing of the same source expense across non-cancelled invoices.
- Editable invoice lines before issuance without mutating source attendance or purchase records.
- Support custom items, contractor service charge, % markup, fixed markup, discounts, configurable GST (CGST/SGST/IGST), customer advance allocation, partial payments, bank details, payment terms, due date.
- States: `DRAFT`, `ISSUED`, `PARTIALLY_PAID`, `PAID`, `OVERDUE`, `CANCELLED`.
- Issued invoices take an immutable snapshot; adjustments require controlled credit/debit notes or cancellation/re-issuance.
- Branded PDF export via Playwright.

### 3.10 Telegram Automation & Notifications
- Single secure Telegram bot (grammY) backed by the exact same domain services as the web app.
- Account linking via expiring single-use 6-8 char pairing codes generated by logged-in web users. Never trust Telegram `@username` alone.
- Workflows: Mark Attendance (multi-select inline toggles, pagination, search, Select All, Copy Previous Day, half-day/OT overrides, conflict check, confirm), Add Group Labour, Add Purchases (with receipt photo), Record Labour Payment, Worker Balance & Statement, Register Worker, Worker Advance, Pending Wages, Daily/Weekly Project Summary, Project Accounts, Site Location, View Invoices.
- Webhook secret verification, persistent `telegram_sessions` with expiry, idempotent `processed_telegram_updates`, duplicate submission guards.
- Automated reminders (cron/job worker): daily attendance pending, purchase update pending, missing site report, weekly wage settlement due, outstanding worker wages, vendor payment due, invoice overdue, budget threshold exceeded; respects Holiday / No-Work Day flags.

### 3.11 Reporting (PDF & Excel)
- 20 structured reports exported in PDF (Playwright HTML-to-PDF) and Excel (ExcelJS) with filters (project, worker, category, vendor, payment method, date range).

---

## 4. Non-Functional Requirements
- **Mobile-First Usability:** Large touch targets (`>= 44px`), bottom mobile navigation bar, fast < 30-second attendance and purchase flows for non-technical supervisors on low-bandwidth sites.
- **PWA Support:** Installable manifest, offline shell caching for static assets, clear online/sync indicator (financial writes require server confirmation to preserve transactional integrity).
- **Financial Integrity:** Zero floating-point math; all ledger mutations inside PostgreSQL `SERIALIZABLE` / `READ COMMITTED` + row-locked (`SELECT ... FOR UPDATE`) transactions.
- **Security & Privacy:** Argon2id/bcrypt password hashing, HTTP-only signed/rotating JWT cookies + CSRF protection, strict tenant ID scoping on every query, private S3/MinIO signed attachments, encrypted bank/UPI PII fields, automated encrypted database backups.
