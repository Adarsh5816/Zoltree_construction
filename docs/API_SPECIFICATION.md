# Zoltree SiteBooks — REST API Specification

**Base URL:** `/api/v1`  
**Content Type:** `application/json` (except multipart uploads `multipart/form-data` and binary PDF/Excel exports)  
**Monetary Convention:** Integer minor units serialized as strings (`amountMinor: "150000"`) alongside `currency` (`"INR"`).  
**Date Convention:** Calendar dates as `YYYY-MM-DD` (evaluated in organization timezone, default `Asia/Kolkata`); timestamps as ISO-8601 UTC.

---

## 1. Authentication & Tenant Onboarding
| Method | Endpoint | Description | Access |
|---|---|---|---|
| `POST` | `/auth/register-company` | Register new organization + Owner user + trial subscription | Public |
| `POST` | `/auth/login` | Email/password login -> sets HTTP-only access & refresh cookies | Public |
| `POST` | `/auth/refresh` | Rotate refresh token & reissue access token | Authenticated Cookie |
| `POST` | `/auth/logout` | Revoke current session & clear cookies | Authenticated |
| `GET` | `/auth/me` | Current user, organization profile, role, assigned project scope | Authenticated |
| `POST` | `/auth/telegram-pairing-code` | Generate expiring single-use Telegram link code (10 min TTL) | Authenticated |

---

## 2. Organization & Settings
| Method | Endpoint | Description | Roles |
|---|---|---|---|
| `GET` | `/organization` | Get current organization settings & branding | Any Org Member (sanitized for Client) |
| `PATCH` | `/organization` | Update name, GSTIN, currency, timezone, bank details, invoice terms, revenue method | `OWNER` |
| `POST` | `/organization/logo` | Upload organization logo (private/signed or brand asset) | `OWNER` |
| `GET` | `/organization/members` | List org users & roles | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT` |
| `POST` | `/organization/members` | Invite/create user and assign org role + project scope | `OWNER` |
| `PATCH` | `/organization/members/:id` | Update role, active status, project scope | `OWNER` |
| `GET` | `/organization/worker-categories` | List default + custom worker categories | Any Org Member |
| `POST` | `/organization/worker-categories` | Add custom worker category | `OWNER`, `PROJECT_MANAGER` |

---

## 3. Super-Admin Portal (`/admin`)
| Method | Endpoint | Description | Roles |
|---|---|---|---|
| `GET` | `/admin/organizations` | List all tenant organizations & subscription status | `PLATFORM_ADMIN` |
| `PATCH` | `/admin/organizations/:id/subscription` | Update plan tier, limits, or status (`ACTIVE` / `SUSPENDED`) | `PLATFORM_ADMIN` |
| `GET` | `/admin/health` | System health, background job queue status, latest backup status | `PLATFORM_ADMIN` |

---

## 4. Dashboards
| Method | Endpoint | Description | Roles |
|---|---|---|---|
| `GET` | `/dashboard/company?preset=MONTHLY&from=...&to=...` | Consolidated KPIs (period + point-in-time as of `to`) + 7 Recharts datasets | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT`, `SITE_SUPERVISOR` (scoped) |
| `GET` | `/dashboard/projects/:projectId?preset=...` | Project-level KPIs, budget utilization, cashflow, missing updates | Assigned Project Members (Client sees sanitized view) |

---

## 5. Projects, Site Logs & GPS Location
| Method | Endpoint | Description | Roles |
|---|---|---|---|
| `GET` | `/projects` | List projects visible to user (status/search filters) | Org Member |
| `POST` | `/projects` | Create project + optional owner details + budget + assigned members | `OWNER`, `PROJECT_MANAGER` |
| `GET` | `/projects/:id` | Get project detail | Project Member |
| `PATCH` | `/projects/:id` | Update project metadata, status, budget, owner details | `OWNER`, `PROJECT_MANAGER` |
| `POST` | `/projects/:id/archive` | Archive project | `OWNER`, `PROJECT_MANAGER` |
| `PUT` | `/projects/:id/location` | Save browser GPS coordinates, accuracy, timestamp, Google Maps link | `OWNER`, `PROJECT_MANAGER`, `SITE_SUPERVISOR` |
| `GET` | `/projects/:id/calendar?view=weekly&startDate=YYYY-MM-DD` | Weekly/monthly site calendar cells (headcount, labour, purchases, status, missing indicator) | Project Member |
| `GET` | `/projects/:id/daily-log/:date` | Full daily site record (attendance, group labour, purchases, payments, photos, log) | Project Member |
| `PUT` | `/projects/:id/daily-log/:date` | Create/update work description, `WORK_DAY` / `HOLIDAY` / `NO_WORK`, notes | `OWNER`, `PROJECT_MANAGER`, `SITE_SUPERVISOR` |
| `POST` | `/projects/:id/members` | Assign/unassign users to project | `OWNER`, `PROJECT_MANAGER` |

---

## 6. Worker Master Directory & Ledger
| Method | Endpoint | Description | Roles |
|---|---|---|---|
| `GET` | `/workers` | Search/filter workers (name, category, project, status, balance status) | `OWNER`, `PROJECT_MANAGER`, `SITE_SUPERVISOR`, `ACCOUNTANT` |
| `POST` | `/workers` | Register worker (auto-generates `WRK-XXXX`, initial wage rate, optional opening balance, project assignments) | `OWNER`, `PROJECT_MANAGER`, `SITE_SUPERVISOR`, `ACCOUNTANT` |
| `GET` | `/workers/:id` | Full worker profile + computed balances + project-wise earnings + attendance + payments + rate history | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT`, `SITE_SUPERVISOR` (masked bank/UPI for supervisor) |
| `PATCH` | `/workers/:id` | Update profile details / employment status / project assignments | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT` |
| `POST` | `/workers/:id/wage-rates` | Add new wage rate with `effectiveFrom` date (never alters past accruals) | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT` |
| `POST` | `/workers/:id/adjustments` | Record authorized adjustment (+ or -) with justification | `OWNER`, `ACCOUNTANT`, `PROJECT_MANAGER` |
| `GET` | `/workers/:id/statement?format=pdf|xlsx&from=...&to=...` | Download worker account statement | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT` |

---

## 7. Attendance & Group Labour
| Method | Endpoint | Description | Roles |
|---|---|---|---|
| `POST` | `/projects/:id/attendance/preview` | Validate multi-select entries, compute wage preview & cross-project conflict check without saving | `OWNER`, `PROJECT_MANAGER`, `SITE_SUPERVISOR` |
| `POST` | `/projects/:id/attendance/batch` | Atomically commit multi-select attendance records + wage accruals | `OWNER`, `PROJECT_MANAGER`, `SITE_SUPERVISOR` |
| `GET` | `/projects/:id/attendance/previous-day?date=YYYY-MM-DD` | Fetch previous working day worker list for "Copy Previous Day" | `OWNER`, `PROJECT_MANAGER`, `SITE_SUPERVISOR` |
| `PATCH` | `/attendance/:recordId` | Edit unpaid & unbilled attendance (creates approval log + updates accrual) | `OWNER`, `PROJECT_MANAGER`, `SITE_SUPERVISOR` (same day) |
| `POST` | `/attendance/:recordId/reverse` | Controlled reversal of attendance with mandatory justification | `OWNER`, `PROJECT_MANAGER` |
| `POST` | `/projects/:id/group-labour` | Record Mode B anonymous/subcontracted group labour expense | `OWNER`, `PROJECT_MANAGER`, `SITE_SUPERVISOR` |
| `POST` | `/group-labour/:id/reverse` | Reverse erroneous group labour entry | `OWNER`, `PROJECT_MANAGER` |

---

## 8. Worker Payments & Advances
| Method | Endpoint | Description | Roles |
|---|---|---|---|
| `POST` | `/worker-payments/preview` | Return worker earned, paid, advances, outstanding & projected remaining balance | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT`, `SITE_SUPERVISOR` |
| `POST` | `/worker-payments` | Record settlement, advance, or authorized adjustment/refund with atomic allocation | `OWNER`, `ACCOUNTANT`, `PROJECT_MANAGER` (supervisor only if org allows) |
| `GET` | `/worker-payments` | List payments with filters | `OWNER`, `ACCOUNTANT`, `PROJECT_MANAGER` |
| `GET` | `/worker-payments/:id/receipt` | Download PDF payment receipt | `OWNER`, `ACCOUNTANT`, `PROJECT_MANAGER` |

---

## 9. Purchases, Vendors & Project Accounts
| Method | Endpoint | Description | Roles |
|---|---|---|---|
| `GET` | `/vendors` | List vendors with outstanding payables | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT`, `SITE_SUPERVISOR` |
| `POST` | `/vendors` | Create vendor | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT`, `SITE_SUPERVISOR` |
| `GET` | `/projects/:id/expenses` | List purchases for project | Project Member (non-Client) |
| `POST` | `/projects/:id/expenses` | Create itemized or quick purchase + optional immediate payment | `OWNER`, `PROJECT_MANAGER`, `SITE_SUPERVISOR`, `ACCOUNTANT` |
| `POST` | `/vendor-payments` | Record vendor payment allocated to unpaid `expenses` | `OWNER`, `ACCOUNTANT`, `PROJECT_MANAGER` |
| `GET` | `/projects/:id/accounts` | Complete project accounting ledger (incurred vs cash, payables, advances, cash balance) | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT` |
| `POST` | `/projects/:id/customer-advances` | Record customer advance inflow | `OWNER`, `ACCOUNTANT`, `PROJECT_MANAGER` |

---

## 10. Invoices, Attachments, Reports & Notifications
| Method | Endpoint | Description | Roles |
|---|---|---|---|
| `GET` | `/projects/:id/invoices/eligible-sources?from=...&to=...` | List unbilled wage accruals, group labour & purchases | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT` |
| `POST` | `/projects/:id/invoices` | Create editable draft invoice & lock source expense links | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT` |
| `PATCH` | `/invoices/:id` | Edit draft items, markup, service charge, discount, GST, advance applied | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT` |
| `POST` | `/invoices/:id/issue` | Finalize immutable snapshot & transition to `ISSUED` | `OWNER`, `PROJECT_MANAGER`, `ACCOUNTANT` |
| `POST` | `/invoices/:id/payments` | Record customer payment against issued invoice | `OWNER`, `ACCOUNTANT`, `PROJECT_MANAGER` |
| `POST` | `/invoices/:id/cancel` | Cancel invoice & release `invoice_expense_links` | `OWNER`, `ACCOUNTANT` |
| `GET` | `/invoices/:id/pdf` | Generate/stream branded invoice PDF via Playwright | Authorized Org/Client Member |
| `POST` | `/attachments/upload` | Validate MIME/size/SHA256 & store private attachment in S3 | Authenticated Org Member |
| `GET` | `/attachments/:id/download` | Authorize tenant & project membership and stream/redirect private S3 object | Authorized Member |
| `GET` | `/reports/:reportType?format=pdf|xlsx&...` | Generate any of the 20 PDF/Excel reports | `OWNER`, `ACCOUNTANT`, `PROJECT_MANAGER` |
| `GET` | `/notifications` | List notifications + unread count | Authenticated |
| `POST` | `/telegram/webhook` | Telegram Bot API webhook endpoint (validated via `X-Telegram-Bot-Api-Secret-Token`) | Telegram Server |
