# Zoltree SiteBooks — Database Design

**Database Engine:** PostgreSQL 16  
**ORM:** Prisma ORM  
**Default Timezone:** `Asia/Kolkata` (stored in UTC timestamps `timestamptz` and organization-local calendar `DATE` columns for attendance/expense dates)  
**Monetary Representation:** `BigInt` integer minor units (e.g., paise where `100 = ₹1.00`)

---

## 1. Core Entity Relationship Diagram (Mermaid)

```mermaid
erDiagram
    organizations ||--o{ organization_members : has
    users ||--o{ organization_members : belongs_to
    organizations ||--o{ subscriptions : subscribes
    organizations ||--o{ projects : owns
    organizations ||--o{ clients : has
    organizations ||--o{ workers : employs
    organizations ||--o{ worker_categories : defines
    organizations ||--o{ vendors : has
    organizations ||--o{ telegram_accounts : links

    projects }o--o| clients : for_client
    projects ||--o{ project_members : assigns_user
    projects ||--o{ project_workers : assigns_worker
    projects ||--o{ project_budgets : budgets
    projects ||--o{ daily_site_logs : logs
    projects ||--o{ attendance_records : records
    projects ||--o{ group_labour_expenses : incurs
    projects ||--o{ expenses : incurs
    projects ||--o{ invoices : bills

    workers }o--|| worker_categories : categorized_as
    workers ||--o{ worker_wage_rates : rate_history
    workers ||--o{ worker_opening_balances : opening
    workers ||--o{ worker_adjustments : adjusted_by
    workers ||--o{ attendance_records : attends
    workers ||--o{ wage_accruals : earns
    workers ||--o{ worker_payments : paid_via

    attendance_records ||--o| wage_accruals : generates
    attendance_records ||--o{ attendance_approvals : approved_by

    worker_payments ||--o{ worker_payment_allocations : allocates_to
    wage_accruals ||--o{ worker_payment_allocations : settled_by

    vendors ||--o{ expenses : supplies
    expenses ||--o{ expense_items : contains
    payments ||--o{ payment_allocations : settles
    expenses ||--o{ payment_allocations : paid_by

    invoices ||--o{ invoice_items : contains
    invoices ||--o{ invoice_expense_links : locks_sources
```

---

## 2. Authoritative Financial Sources & No-Duplicate-Balance Rule

Zoltree SiteBooks strictly avoids maintaining independently editable running balances on `workers` or `projects`. All balances are derived deterministically from immutable/append-mostly financial ledger tables (with transactional row-level locking during mutations):

| Metric | Authoritative Source Table(s) |
|---|---|
| **Individual Labour Earned Wages** | `wage_accruals` (status = `ACTIVE`, 1:1 with approved `attendance_records`) |
| **Worker Opening Balance** | `worker_opening_balances` |
| **Worker Adjustments** | `worker_adjustments` (status = `APPROVED`) |
| **Worker Wage Settlements & Advances** | `worker_payments` + `worker_payment_allocations` |
| **Group Labour Expenses** | `group_labour_expenses` (status = `APPROVED`) |
| **Purchase / Other Expenses** | `expenses` + `expense_items` (status != `CANCELLED`) |
| **Vendor & Customer Cash Payments** | `payments` + `payment_allocations` |
| **Billed Invoices & Eligibility Locks** | `invoices` + `invoice_items` + `invoice_expense_links` |

---

## 3. Complete Table Catalog (35+ Tables)

### 3.1 Multi-Tenant & Auth
1. **`organizations`**: `id`, `name`, `slug` (unique), `logoStorageKey`, `gstin`, `pan`, `address`, `phone`, `email`, `currency` (`INR`), `minorUnitExponent` (`2`), `timezone` (`Asia/Kolkata`), `invoicePrefix`, `invoiceNextSeq`, `defaultServiceChargeBps`, `defaultGstBps`, `bankName`, `bankAccountNoEnc`, `bankIfsc`, `bankBranch`, `invoiceTerms`, `revenueRecognitionMethod` (`INVOICED` | `CASH_RECEIVED` | `ACCRUAL`), `budgetAlertThresholdPct` (`80`), `status`, `createdAt`, `updatedAt`.
2. **`users`**: `id`, `email` (unique), `phone`, `fullName`, `passwordHash`, `isPlatformAdmin` (boolean), `isActive`, `lastLoginAt`, `createdAt`, `updatedAt`.
3. **`organization_members`**: `id`, `organizationId`, `userId`, `role` (`OWNER`, `PROJECT_MANAGER`, `SITE_SUPERVISOR`, `ACCOUNTANT`, `CLIENT`), `scopeAllProjects` (boolean), `isActive`, `invitedById`, `createdAt`. Unique `(organizationId, userId)`.
4. **`subscriptions`**: `id`, `organizationId`, `planCode` (`TRIAL`, `STARTER`, `GROWTH`, `ENTERPRISE`), `status` (`TRIALING`, `ACTIVE`, `PAST_DUE`, `SUSPENDED`, `CANCELLED`), `maxProjects`, `maxWorkers`, `maxUsers`, `trialEndsAt`, `currentPeriodStart`, `currentPeriodEnd`, `createdAt`, `updatedAt`.
5. **`user_sessions`**: `id`, `userId`, `organizationId`, `refreshTokenHash`, `userAgent`, `ipAddress`, `expiresAt`, `revokedAt`, `createdAt`.

### 3.2 Projects, Clients & Site Logs
6. **`clients`**: `id`, `organizationId`, `name`, `phone`, `email`, `address`, `gstin`, `notes`, `createdAt`.
7. **`projects`**: `id`, `organizationId`, `clientId`, `referenceNo` (unique per org), `name`, `projectType`, `startDate` (DATE), `expectedCompletionDate` (DATE), `status` (`PLANNING`, `ACTIVE`, `ON_HOLD`, `COMPLETED`, `ARCHIVED`), `estimatedBudgetMinor` (BigInt), `contractAmountMinor` (BigInt), `billingMethod` (`FIXED_PRICE`, `COST_PLUS`, `ITEM_RATE`, `MILESTONE`), `managerUserId`, `description`, `ownerName`, `ownerPhone`, `ownerEmail`, `ownerAddress`, `siteLatitude` (Decimal 10,7), `siteLongitude` (Decimal 10,7), `siteGpsAccuracyM` (Decimal 8,2), `siteLocationCapturedAt`, `siteLocationCapturedById`, `googleMapsUrl`, `createdAt`, `updatedAt`.
8. **`project_members`**: `id`, `organizationId`, `projectId`, `userId`, `projectRole` (`MANAGER`, `SUPERVISOR`, `CLIENT_VIEWER`), `createdAt`. Unique `(projectId, userId)`.
9. **`project_budgets`**: `id`, `organizationId`, `projectId`, `category` (`LABOUR`, `MATERIALS`, `SUBCONTRACT`, `EQUIPMENT`, `OVERHEAD`, `TOTAL`), `allocatedAmountMinor` (BigInt), `notes`, `createdAt`, `updatedAt`.
10. **`daily_site_logs`**: `id`, `organizationId`, `projectId`, `logDate` (DATE), `dayStatus` (`WORK_DAY`, `HOLIDAY`, `NO_WORK`), `workDescription`, `weatherNotes`, `notes`, `createdById`, `updatedById`, `createdAt`, `updatedAt`. Unique `(organizationId, projectId, logDate)`.

### 3.3 Workers & Wage Rates
11. **`worker_categories`**: `id`, `organizationId`, `name`, `isDefault`, `isActive`, `createdAt`. Unique `(organizationId, name)`.
12. **`workers`**: `id`, `organizationId`, `workerCode` (e.g. `WRK-0001`, unique per org), `fullName`, `categoryId`, `mobileNumber`, `dailyWageMinor` (BigInt — current active cache synced with latest effective rate), `overtimeHourlyRateMinor` (BigInt?), `address`, `profilePhotoKey`, `joiningDate` (DATE), `employmentStatus` (`ACTIVE`, `INACTIVE`, `ON_HOLD`), `bankAccountNameEnc`, `bankAccountNoEnc`, `bankIfscEnc`, `bankNameEnc`, `upiIdEnc`, `notes`, `createdById`, `createdAt`, `updatedAt`.
13. **`worker_wage_rates`**: `id`, `organizationId`, `workerId`, `dailyWageMinor` (BigInt), `overtimeHourlyRateMinor` (BigInt?), `effectiveFrom` (DATE), `effectiveTo` (DATE?), `reason`, `createdById`, `createdAt`. Index `(organizationId, workerId, effectiveFrom)`.
14. **`project_workers`**: `id`, `organizationId`, `projectId`, `workerId`, `assignedAt`, `unassignedAt`, `isActive`. Unique `(projectId, workerId)`.
15. **`worker_opening_balances`**: `id`, `organizationId`, `workerId`, `asOfDate` (DATE), `payableAmountMinor` (BigInt, can be positive owed to worker), `advanceBalanceMinor` (BigInt), `notes`, `createdById`, `createdAt`.
16. **`worker_adjustments`**: `id`, `organizationId`, `workerId`, `projectId` (nullable), `adjustmentDate` (DATE), `signedAmountMinor` (BigInt, `+` increases payable, `-` decreases payable), `reason`, `relatedAttendanceId` (nullable), `status` (`PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `REVERSED`), `createdById`, `approvedById`, `approvedAt`, `createdAt`.

### 3.4 Attendance, Wage Accruals & Group Labour
17. **`attendance_records`**: `id`, `organizationId`, `projectId`, `workerId`, `attendanceDate` (DATE), `workSegment` (`DEFAULT`, `MORNING`, `AFTERNOON`, `NIGHT`), `attendanceType` (`FULL_DAY`, `HALF_DAY`, `HOURLY`, `ABSENT`, `CUSTOM`), `unitsMilli` (Int: `1000` = 1.00 day, `500` = 0.50 day), `hoursWorked` (Decimal 5,2?), `standardWorkHours` (Decimal 4,2 default 8.00), `wageRateSnapshotMinor` (BigInt), `overtimeHours` (Decimal 5,2 default 0), `overtimeRateSnapshotMinor` (BigInt default 0), `allowanceMinor` (BigInt default 0), `specialAdjustmentMinor` (BigInt default 0), `notes`, `status` (`PENDING_APPROVAL`, `APPROVED`, `REVERSED`), `isCrossProjectException` (boolean), `exceptionReason`, `sourceChannel` (`WEB`, `TELEGRAM`), `createdById`, `updatedById`, `createdAt`, `updatedAt`.
    - Partial unique index / active uniqueness: `UNIQUE (organizationId, projectId, workerId, attendanceDate, workSegment)` where `status != 'REVERSED'` (enforced via `activeKey` or partial unique SQL index in Prisma migration).
18. **`attendance_approvals`**: `id`, `organizationId`, `attendanceRecordId`, `action` (`SUBMITTED`, `APPROVED`, `EXCEPTION_APPROVED`, `EDITED`, `REVERSED`), `actorUserId`, `justification`, `previousSnapshotJson`, `newSnapshotJson`, `createdAt`.
19. **`wage_accruals`**: `id`, `organizationId`, `attendanceRecordId` (unique), `workerId`, `projectId`, `accrualDate` (DATE), `baseWageMinor` (BigInt), `overtimeWageMinor` (BigInt), `allowanceMinor` (BigInt), `adjustmentMinor` (BigInt), `totalWageMinor` (BigInt), `status` (`ACTIVE`, `REVERSED`), `reversedByAccrualId`, `createdAt`.
20. **`group_labour_expenses`**: `id`, `organizationId`, `projectId`, `expenseDate` (DATE), `categoryId`, `subcontractorName`, `headcount` (Int), `ratePerHeadMinor` (BigInt?), `totalAmountMinor` (BigInt), `notes`, `status` (`APPROVED`, `REVERSED`), `sourceChannel` (`WEB`, `TELEGRAM`), `createdById`, `createdAt`.

### 3.5 Worker Payments & Allocations
21. **`worker_payments`**: `id`, `organizationId`, `workerId`, `paymentRefNo` (unique per org, e.g. `WP-0001`), `paymentDate` (DATE), `amountMinor` (BigInt), `paymentType` (`WAGE_SETTLEMENT`, `ADVANCE`, `ADVANCE_RECOVERY`, `REFUND_REVERSAL`), `paymentMethod` (`CASH`, `UPI`, `BANK_TRANSFER`, `OTHER`), `paymentSource`, `transactionRef`, `proofAttachmentId`, `allocationStrategy` (`SINGLE_PROJECT`, `MULTI_PROJECT`, `FIFO_OLDEST`, `ADVANCE`), `notes`, `approvalStatus` (`PENDING_APPROVAL`, `APPROVED`, `REVERSED`), `sourceChannel` (`WEB`, `TELEGRAM`), `createdById`, `approvedById`, `approvedAt`, `createdAt`.
22. **`worker_payment_allocations`**: `id`, `organizationId`, `workerPaymentId`, `projectId`, `wageAccrualId` (nullable — set when linked to specific accrual via FIFO or direct settlement), `allocatedAmountMinor` (BigInt), `createdAt`.

### 3.6 Vendors, Purchases & General Payments
23. **`vendors`**: `id`, `organizationId`, `name`, `contactPerson`, `phone`, `email`, `gstin`, `address`, `notes`, `isActive`, `createdAt`, `updatedAt`.
24. **`expenses`**: `id`, `organizationId`, `projectId`, `vendorId` (nullable), `expenseRefNo` (unique per org), `purchaseDate` (DATE), `category` (`MATERIALS`, `EQUIPMENT`, `FUEL`, `TRANSPORT`, `SUBCONTRACT`, `UTILITIES`, `OTHER`), `isQuickEntry` (boolean), `totalAmountMinor` (BigInt), `paidAmountMinor` (BigInt — updated strictly inside payment allocation tx), `paymentStatus` (`PAID`, `PARTIALLY_PAID`, `UNPAID`), `notes`, `status` (`ACTIVE`, `CANCELLED`), `sourceChannel` (`WEB`, `TELEGRAM`), `createdById`, `createdAt`, `updatedAt`.
25. **`expense_items`**: `id`, `organizationId`, `expenseId`, `itemName`, `quantity` (Decimal 12,3), `unit`, `unitPriceMinor` (BigInt), `lineTotalMinor` (BigInt).
26. **`payments`**: `id`, `organizationId`, `projectId` (nullable if split), `direction` (`OUTFLOW_VENDOR`, `INFLOW_CUSTOMER_ADVANCE`, `INFLOW_INVOICE`, `REFUND_IN`, `REFUND_OUT`), `vendorId` (nullable), `clientId` (nullable), `paymentRefNo` (unique per org), `paymentDate` (DATE), `amountMinor` (BigInt), `paymentMethod` (`CASH`, `UPI`, `BANK_TRANSFER`, `CHEQUE`, `OTHER`), `paymentSource`, `transactionRef`, `notes`, `status` (`CONFIRMED`, `REVERSED`), `createdById`, `createdAt`.
27. **`payment_allocations`**: `id`, `organizationId`, `paymentId`, `projectId`, `expenseId` (nullable), `invoiceId` (nullable), `allocatedAmountMinor` (BigInt), `createdAt`.

### 3.7 Invoicing
28. **`invoices`**: `id`, `organizationId`, `projectId`, `clientId` (nullable), `invoiceNumber` (unique per org), `billingPeriodStart` (DATE), `billingPeriodEnd` (DATE), `issueDate` (DATE?), `dueDate` (DATE?), `status` (`DRAFT`, `ISSUED`, `PARTIALLY_PAID`, `PAID`, `OVERDUE`, `CANCELLED`), `subtotalMinor` (BigInt), `serviceChargeBps` (Int default 0), `serviceChargeMinor` (BigInt default 0), `markupType` (`NONE`, `PERCENTAGE`, `FIXED`), `markupValue` (BigInt default 0), `markupMinor` (BigInt default 0), `discountMinor` (BigInt default 0), `taxableAmountMinor` (BigInt), `gstRateBps` (Int default 0), `cgstMinor` (BigInt default 0), `sgstMinor` (BigInt default 0), `igstMinor` (BigInt default 0), `totalAmountMinor` (BigInt), `advanceAppliedMinor` (BigInt default 0), `amountPaidMinor` (BigInt default 0), `balanceDueMinor` (BigInt), `paymentTerms`, `notes`, `issuedSnapshotJson` (JsonB — immutable upon issue), `pdfAttachmentId`, `createdById`, `issuedById`, `issuedAt`, `createdAt`, `updatedAt`.
29. **`invoice_items`**: `id`, `organizationId`, `invoiceId`, `sourceType` (`INDIVIDUAL_LABOUR`, `GROUP_LABOUR`, `PURCHASE`, `CUSTOM`), `description`, `quantity` (Decimal 12,3), `unit`, `unitPriceMinor` (BigInt), `lineTotalMinor` (BigInt), `sortOrder` (Int).
30. **`invoice_expense_links`**: `id`, `organizationId`, `invoiceId`, `sourceType` (`WAGE_ACCRUAL`, `GROUP_LABOUR`, `PURCHASE_EXPENSE`), `wageAccrualId` (nullable), `groupLabourExpenseId` (nullable), `expenseId` (nullable), `allocatedAmountMinor` (BigInt), `isActive` (boolean — false if invoice cancelled). Partial unique indexes prevent the same active source record from being linked to two non-cancelled invoices!

### 3.8 Attachments, Telegram, Notifications, Audit
31. **`attachments`**: `id`, `organizationId`, `entityType` (`PROJECT_DOCUMENT`, `SITE_PHOTO`, `EXPENSE_RECEIPT`, `WORKER_PHOTO`, `PAYMENT_PROOF`, `INVOICE_PDF`, `REPORT_EXPORT`), `entityId`, `projectId` (nullable), `fileName`, `mimeType`, `sizeBytes`, `storageKey`, `sha256`, `uploadedById`, `createdAt`.
32. **`telegram_pairing_codes`**: `id`, `organizationId`, `userId`, `codeHash`, `expiresAt`, `usedAt`, `createdAt`.
33. **`telegram_accounts`**: `id`, `organizationId`, `userId`, `telegramUserId` (BigInt), `telegramChatId` (BigInt), `telegramUsername`, `firstName`, `isActive`, `linkedAt`, `unlinkedAt`. Unique `(telegramUserId, organizationId)` and active `(telegramUserId)` constraint.
34. **`telegram_sessions`**: `id`, `telegramUserId` (BigInt), `chatId` (BigInt), `organizationId`, `userId`, `workflow` (string), `step` (string), `stateJson` (JsonB), `expiresAt`, `updatedAt`. Unique `(telegramUserId, chatId)`.
35. **`processed_telegram_updates`**: `id`, `updateId` (BigInt unique), `chatId` (BigInt), `processedAt`.
36. **`notifications`**: `id`, `organizationId`, `userId` (nullable = org-wide), `projectId` (nullable), `type`, `title`, `message`, `channel` (`IN_APP`, `TELEGRAM`), `status` (`PENDING`, `SENT`, `READ`, `FAILED`), `dedupeKey`, `sentAt`, `readAt`, `createdAt`.
37. **`audit_logs`**: `id`, `organizationId` (nullable for platform admin), `actorUserId`, `actorRole`, `channel` (`WEB`, `TELEGRAM`, `SYSTEM_JOB`), `action`, `entityType`, `entityId`, `ipAddress`, `metadataJson`, `createdAt`.

---

## 4. Key Indexes & Constraints
- Every tenant table has composite index `(organizationId, ...)` for fast tenant-scoped queries.
- `attendance_records`: `(organizationId, workerId, attendanceDate)` for cross-project daily validation; `(organizationId, projectId, attendanceDate)` for daily site calendars.
- `wage_accruals`: `(organizationId, workerId, status, accrualDate)` for FIFO wage settlement allocation.
- `expenses`: `(organizationId, projectId, purchaseDate)` and `(organizationId, vendorId, paymentStatus)`.
- `audit_logs`: `(organizationId, createdAt DESC)` and `(entityType, entityId)`.
