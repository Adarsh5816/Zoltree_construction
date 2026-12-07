# Zoltree SiteBooks — Financial Rules & Accounting Invariants

This document is the authoritative specification for all monetary calculations, wage accruals, payment allocations, project accounting, and invoicing rules in Zoltree SiteBooks.

---

## 1. Fundamental Monetary Representation

1. **Zero Floating-Point Rule:** IEEE-754 `number` arithmetic (`+`, `-`, `*`, `/`) MUST NOT be used for financial calculations on backend or frontend.
2. **Integer Minor Units (`BigInt`):** All currency amounts are stored and calculated in the currency's smallest minor unit (`100` minor units = `1.00 INR` / `USD` / `AED` where exponent = 2).
3. **Rational Multiplication for Units/Rates:**
   - Attendance units are stored as `unitsMilli` (`1000` = 1.00 day, `500` = 0.50 day).
   - Overtime hours are stored as `overtimeMinutes` (integer minutes) or `Decimal(5,2)` converted to exact integer hundredths (`hoursCenti`).
   - Formula using `BigInt` half-up rounding:
     ```text
     baseWageMinor     = roundHalfUp(wageRateSnapshotMinor * BigInt(unitsMilli), 1000n)
     overtimeWageMinor = roundHalfUp(overtimeRateSnapshotMinor * BigInt(overtimeCenti), 100n)
     totalWageMinor    = baseWageMinor + overtimeWageMinor + allowanceMinor + specialAdjustmentMinor
     ```
   - `roundHalfUp(num, den)`: `(num >= 0n ? (num + den / 2n) / den : -((-num + den / 2n) / den))`.

---

## 2. Financial Transaction Flow

```mermaid
flowchart LR
    ATT["Approved Individual Attendance<br/>(Mode A)"] -->|1:1 Atomic Tx| ACC["Wage Accrual<br/>(+Worker Earned, +Project Labour Expense)"]
    GRP["Group Labour Entry<br/>(Mode B)"] -->|Atomic Tx| P_EXP["Project Labour Expense<br/>(No Individual Worker Balance)"]
    PUR["Purchase Entry<br/>(Paid / Unpaid / Partial)"] -->|Atomic Tx| V_EXP["Project Purchase Expense<br/>(+Vendor Payable if Unpaid/Partial)"]

    WPAY["Worker Wage Settlement"] -->|Reduces Payable| W_BAL["Worker Payable Balance"]
    WPAY -->|Increases| CASH_OUT["Project Cash Outflow"]
    WPAY -.->|NEVER creates| P_EXP

    WADV["Worker Advance"] -->|Increases| ADV_BAL["Worker Advance Balance"]
    WADV -->|Increases| CASH_OUT

    VPAY["Vendor Payment"] -->|Settles| V_EXP
    VPAY -->|Increases| CASH_OUT
    VPAY -.->|NEVER duplicates| V_EXP

    CADV["Customer Advance / Invoice Payment"] -->|Increases| CASH_IN["Project Cash Inflow"]

    ACC -->|Unbilled Lock| INV["Customer Invoice"]
    GRP -->|Unbilled Lock| INV
    PUR -->|Unbilled Lock| INV
    INV -.->|Editable Draft / Immutable Issued| SNAP["Issued Invoice Snapshot<br/>(Never alters source records)"]
```

---

## 3. Wage Calculation & Rate History Rules

1. **Effective-Date Rate Lookup:** When marking attendance on `attendanceDate`, the Wage Engine selects the active `worker_wage_rates` record where `effectiveFrom <= attendanceDate` and (`effectiveTo IS NULL` OR `effectiveTo >= attendanceDate`), ordered by `effectiveFrom DESC, createdAt DESC`.
2. **Immutable Rate Snapshot:** `wageRateSnapshotMinor` and `overtimeRateSnapshotMinor` are copied onto `attendance_records` at entry/approval time.
3. **Historical Protection:** Updating a worker's wage rate creates a new `worker_wage_rates` row with an `effectiveFrom` date and updates `workers.dailyWageMinor` cache only if effective today or latest. Historical `attendance_records` and `wage_accruals` are **NEVER** recalculated.
4. **Cross-Project Daily Attendance Validation:**
   - Query sum of `unitsMilli` for `(organizationId, workerId, attendanceDate)` across **all projects** where `status != 'REVERSED'`.
   - If `existingUnitsMilli + newUnitsMilli <= 1000` (e.g., two `0.50` half-days across two projects): **Allowed**.
   - If `existingUnitsMilli + newUnitsMilli > 1000`: **Blocked by default** (`409 CONFLICT` / `CROSS_PROJECT_LIMIT_EXCEEDED`).
   - Only `OWNER` or `PROJECT_MANAGER` may override with `isCrossProjectException = true` and non-empty `exceptionReason`, creating an `EXCEPTION_APPROVED` row in `attendance_approvals` and `audit_logs`.
5. **Editing & Reversing Attendance:**
   - If an attendance record's `wage_accrual` has **zero** `worker_payment_allocations` AND **zero** active `invoice_expense_links`: authorized users may edit it (recomputing the accrual and logging `previousSnapshot` -> `newSnapshot` in `attendance_approvals`).
   - If the accrual has already been **settled by a payment** or **locked by an issued invoice**: direct edit/delete is **blocked**. Corrections MUST be performed via an authorized `worker_adjustments` entry (by `OWNER` / `ACCOUNTANT` / `PROJECT_MANAGER`) or a controlled reversal + replacement with audit justification.

---

## 4. Worker Ledger & Payment Allocation Rules

For any worker as of reporting date $D$:
- **Opening Payable ($O$):** Sum of `worker_opening_balances.payableAmountMinor` where `asOfDate <= D`.
- **Earned Wages ($E$):** Sum of `wage_accruals.totalWageMinor` where `status = 'ACTIVE'` and `accrualDate <= D`.
- **Approved Adjustments ($J$):** Sum of `worker_adjustments.signedAmountMinor` where `status = 'APPROVED'` and `adjustmentDate <= D`.
- **Settled Wage Payments ($P$):** Sum of `worker_payment_allocations.allocatedAmountMinor` joined to `worker_payments` where `approvalStatus = 'APPROVED'`, `paymentType = 'WAGE_SETTLEMENT'`, and `paymentDate <= D`.
- **Outstanding Payable Balance:**
  $$\text{Outstanding} = O + E + J - P$$
- **Worker Advance Balance ($A$):**
  $$\text{AdvanceBalance} = \text{OpeningAdvance} + \text{AdvancePaid} - \text{AdvanceRecovered} - \text{AdvanceRefunded}$$

### Payment Allocation Strategies
1. **`SINGLE_PROJECT`**: Allocates `amountMinor` against unpaid `wage_accruals` in the specified project (FIFO by `accrualDate ASC, createdAt ASC`). Any remaining portion after settling project accruals can either be blocked (if settlement-only) or allocated as unlinked project settlement/advance per explicit user choice.
2. **`MULTI_PROJECT`**: User supplies explicit `[{ projectId, amountMinor }]` whose sum strictly equals `payment.amountMinor`. Each slice settles accruals in that project FIFO.
3. **`FIFO_OLDEST`**: Automatically settles oldest unpaid `wage_accruals` across all projects ordered by `accrualDate ASC, createdAt ASC`, creating one `worker_payment_allocations` row per project/accrual slice.
4. **`ADVANCE`**: Records `paymentType = 'ADVANCE'`, increases worker's advance balance without reducing wage accruals until explicitly recovered/applied.
5. **Concurrency Safety:** Payment creation locks the worker row (`SELECT ... FOR UPDATE` inside `prisma.$transaction`) to prevent concurrent requests from over-allocating or exceeding outstanding wages.

---

## 5. Purchase & Vendor Payment Rules

1. Every purchase creates an `expenses` header (`totalAmountMinor = sum(expense_items.lineTotalMinor)` or quick-entry `totalAmountMinor`).
2. If recorded as `PAID` immediately (e.g., cash site purchase), the same atomic transaction creates:
   - `expenses` (`paidAmountMinor = totalAmountMinor`, `paymentStatus = 'PAID'`)
   - `payments` (`direction = 'OUTFLOW_VENDOR'`, `amountMinor = totalAmountMinor`)
   - `payment_allocations` (`expenseId`, `projectId`, `allocatedAmountMinor = totalAmountMinor`)
3. If `PARTIALLY_PAID`, an initial payment is created for the paid portion and `totalAmountMinor - paidAmountMinor` remains Vendor Payable.
4. Subsequent Vendor Payments allocate against unpaid `expenses`, updating `expenses.paidAmountMinor` and `paymentStatus` without creating a second expense record.

---

## 6. Project Accounting & Dashboard Reconciliation

For a Project $P$ over period $[T_1, T_2]$ (and point-in-time as of $T_2$):
- **Incurred Labour Expense (period):** `SUM(wage_accruals.totalWageMinor [ACTIVE]) + SUM(group_labour_expenses.totalAmountMinor [APPROVED])`.
- **Incurred Purchase Expense (period):** `SUM(expenses.totalAmountMinor [ACTIVE])`.
- **Total Project Incurred Expense:** `Incurred Labour + Incurred Purchase`.
- **Actual Cash Outflow (period):** `SUM(worker_payment_allocations where paymentDate in [T1,T2]) + SUM(vendor payment_allocations where paymentDate in [T1,T2])`.
- **Customer Cash Inflow (period):** `SUM(payments where direction IN (INFLOW_CUSTOMER_ADVANCE, INFLOW_INVOICE) and paymentDate in [T1,T2])`.
- **Project Cash Balance (as of $T_2$):** `Cumulative Customer Cash Inflow (<= T2) - Cumulative Actual Cash Outflow (<= T2)`.
- **Budget Utilization % (as of $T_2$):** `(Cumulative Incurred Expense / estimatedBudgetMinor) * 100`.
- **Revenue Recognition (configurable per org):**
  - `INVOICED`: Revenue = total issued/paid invoices (`taxableAmountMinor` or `totalAmountMinor` per tax-exclusive margin policy — we report net of GST for project margin).
  - `CASH_RECEIVED`: Revenue = customer payments received.
  - `ACCRUAL`: Revenue = billable incurred costs + markup / percentage completion.

---

## 7. Invoicing & Double-Billing Prevention

1. When generating an invoice draft for `(projectId, billingPeriodStart, billingPeriodEnd)`, the backend queries:
   - `wage_accruals` (`ACTIVE`) in period not present in active `invoice_expense_links`.
   - `group_labour_expenses` (`APPROVED`) in period not present in active `invoice_expense_links`.
   - `expenses` (`ACTIVE`) in period not present in active `invoice_expense_links`.
2. Adding eligible items creates `invoice_expense_links` inside a serializable/locked transaction; database partial unique indexes guarantee an expense/accrual cannot be actively linked to two invoices concurrently.
3. Users may edit `invoice_items` descriptions, quantities, unit prices, add custom items, apply contractor service charge / markup / discount / GST / customer advance allocation while in `DRAFT`. None of these edits mutate `wage_accruals` or `expenses`.
4. Upon transitioning to `ISSUED`, `issuedSnapshotJson` captures the exact serialized invoice state. Cancelled invoices set `invoice_expense_links.isActive = false`, releasing source expenses if re-billing is needed.
