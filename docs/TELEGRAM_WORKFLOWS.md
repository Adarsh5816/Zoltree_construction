# Zoltree SiteBooks — Telegram Automation Workflows

**Library:** `grammY`  
**Transport:** HTTPS Webhook (`POST /api/v1/telegram/webhook`) in production (with long-polling toggle for local development)  
**Shared Core:** Every action invokes the exact same backend domain services, validation, RBAC, and transactional guards as the web application.

---

## 1. Account Linking & Authorization

1. Logged-in web user clicks **"Link Telegram"** in Settings -> `POST /api/v1/auth/telegram-pairing-code` generates a single-use 8-character uppercase alphanumeric code (valid 10 minutes, stored as SHA-256 hash in `telegram_pairing_codes`).
2. User opens the Zoltree SiteBooks Telegram Bot and sends `/link <CODE>` (or selects "Link Account" from `/start`).
3. Backend verifies hash, expiry, unused state, binds `telegramUserId` + `telegramChatId` to `(organizationId, userId)` in `telegram_accounts`, marks code used, and logs `TELEGRAM_LINKED` in `audit_logs`.
4. **Security Rule:** Telegram `@username` is NEVER used for authorization. Every incoming update resolves `telegramUserId` -> active `telegram_accounts` -> `organization_members` + `project_members`. Unlinked users only see pairing instructions.

---

## 2. Main Menu (`Hi` or `/start`)

Displayed as a clean 2-column Reply/Inline Keyboard filtered by user permissions:
- `Mark Attendance` | `Group Labour Expense`
- `Add Purchases` | `Record Labour Payment`
- `Worker Balance` | `Register Worker`
- `Worker Advance` | `Pending Wages`
- `Daily Project Summary` | `Weekly Project Summary`
- `Project Accounts` | `Site Location`
- `View Invoices`

Every interactive step includes `⬅️ Back` and `❌ Cancel` inline buttons.

---

## 3. Core Workflow State Machines

### 3.1 Attendance Workflow (`ATTENDANCE`)
1. **Date:** `[Today]` `[Yesterday]` `[Custom Date (DD-MM-YYYY)]`
2. **Project:** Paginated list of active projects authorized for this user.
3. **Worker Multi-Select:**
   - Displays page of 8 workers with toggle buttons (`✅ Ramesh (Mason)` / `⬜ Suresh (Helper)`).
   - Footer controls: `[◀ Prev]` `[Page 1/3]` `[Next ▶]`, `[✅ Select All]`, `[📋 Copy Yesterday]`, `[🔍 Search]`, `[Continue ➡]`.
4. **Customize Entries (Optional):** User can tap any selected worker to switch `Full Day` -> `Half Day`, add `OT Hours`, or adjust wage override (if authorized).
5. **Preview & Validation:** Calls shared `attendanceService.previewBatch(...)`:
   - Checks existing duplicates and cross-project >1.0 day conflicts.
   - Displays summary: Project, Date, Headcount, Units, Total Wages, and any conflict alerts.
6. **Confirm & Save:** Calls `attendanceService.commitBatch(...)` -> returns reference number & updated daily project summary.

### 3.2 Purchase Workflow (`PURCHASE`)
1. Select Date (`Today` / `Yesterday` / `Custom`).
2. Select Project.
3. Enter items in fast text format (`Cement 10 bags @ 380` or quick `Diesel 2500`) — loops to accept multiple items until user taps `[Done Adding Items]`.
4. Optional Vendor selection (or `Skip / Cash Vendor`) + Payment Status (`Paid` / `Unpaid` / `Partially Paid`).
5. Optional Receipt Photo upload (bot downloads Telegram file via `getFile`, validates MIME/size, stores in private S3 `attachments`).
6. Display itemized total -> `[✅ Confirm & Save]` -> commits via `purchaseService.createExpense(...)`.

### 3.3 Worker Payment & Advance Workflow (`WORKER_PAYMENT` / `WORKER_ADVANCE`)
1. Search worker by name/code/mobile -> select worker.
2. Bot displays live summary: Earned Wages, Total Paid, Advances, Outstanding Balance.
3. Enter payment amount (or tap `[Pay Full Outstanding]`).
4. Select Payment Date (`Today` / `Yesterday` / `Custom`).
5. Select Method (`Cash` / `UPI` / `Bank Transfer`).
6. Select Allocation (`FIFO Oldest Unpaid First` / `Select Project` / `Record as Advance` — advance/adjustments verify role permission).
7. Confirmation screen showing Remaining Balance -> `[✅ Confirm Payment]` -> commits atomically -> sends payment reference + `[📄 Download Receipt PDF]` button.

### 3.4 Worker Balance Workflow (`WORKER_BALANCE`)
1. Search & select worker -> displays distinct working days, total attendance units, earned wages, total paid, outstanding wages, advances, and last 5 payments.
2. Inline buttons: `[📊 Project-Wise Breakdown]`, `[📄 Download Statement PDF]`.

---

## 4. Reliability, Concurrency & Idempotency
- **Webhook Secret:** Rejects requests without matching `X-Telegram-Bot-Api-Secret-Token` (`401`).
- **Idempotency (`processed_telegram_updates`):** Inserts `updateId` inside a transaction before executing state mutations. Duplicate Telegram webhook retries return `200 OK` immediately without re-executing financial writes.
- **Submission Nonce:** Every confirmation callback embeds a one-time `confirmToken` stored in `telegram_sessions.stateJson`; double-tapping Confirm ignores the second tap cleanly.
- **Session Expiry:** Sessions expire after 30 minutes of inactivity; expired sessions prompt the user politely and return to Main Menu.
