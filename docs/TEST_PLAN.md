# Zoltree SiteBooks — Test Plan

**Testing Stack:** Vitest (Unit & Integration), Supertest (HTTP API + Tenant/RBAC tests), Playwright (End-to-End UI + PDF verification), PostgreSQL test database (isolated schema/DB per run).

---

## 1. Mandatory Test Matrix (Section 21 Coverage)

| # | Scenario | Level | Assertion Focus |
|---|---|---|---|
| 1 | Register worker & assign to multiple projects | Integration | Single `workers` record, auto-generated `WRK-XXXX`, multiple `project_workers` links |
| 2 | Mark attendance for multiple workers (batch) | Integration | Atomic creation of `attendance_records` + `wage_accruals` |
| 3 | Automatic wage calculation (full/half/hourly/OT/allowances) | Unit + Integration | Exact `BigInt` minor-unit math without floating-point errors |
| 4 | Project labour expense calculation (Mode A + Mode B) | Integration | Individual accruals + group labour summed accurately; separate display |
| 5 | Worker payable balances | Integration | `opening + accruals + adjustments - settlements` matches across API/profile |
| 6 | Record partial wage payment | Integration | Reduces outstanding payable; increases cash outflow |
| 7 | Verify payment does not count expense twice | Integration | Project incurred labour cost unchanged after wage settlement |
| 8 | Settle wages across multiple projects (`MULTI_PROJECT` & `FIFO_OLDEST`) | Integration | Exact `worker_payment_allocations` per project/accrual |
| 9 | Record worker advance | Integration | Increases advance balance without altering earned wages; cash outflow increases |
| 10 | Change wage rate & protect historical wages | Integration | New `worker_wage_rates` row leaves prior `wage_accruals` untouched |
| 11 | Mark half-day attendance | Unit + Integration | `unitsMilli = 500`, `0.5 * rate` rounded half-up |
| 12 | Cross-project attendance validation | Integration | Two `0.5` half-days across two projects allowed; `1.0 + 0.5` blocked unless manager/owner exception with justification |
| 13 | Prevent duplicate attendance | Integration | Same `(worker, project, date, segment)` rejected (`409`) |
| 14 | Edit unpaid & unbilled attendance | Integration | Updates accrual + logs `attendance_approvals` diff |
| 15 | Correct previously settled attendance via authorized adjustment | Integration | Direct edit blocked (`409`); `worker_adjustments` adjusts payable with audit trail |
| 16 | Process duplicate Telegram webhook events | Integration | Second identical `update_id` returns `200` with zero duplicate DB mutations |
| 17 | Enforce tenant isolation | Integration | Org B user attempting read/write on Org A project/worker/invoice gets `404`/`403` |
| 18 | Enforce project permissions | Integration | Supervisor unassigned to Project B blocked; Client blocked from wage/vendor internals |
| 19 | Generate invoice from approved expenses | Integration | Pulls eligible accruals, group labour & purchases; creates `invoice_expense_links` |
| 20 | Prevent duplicate invoice expense allocation | Integration | Second draft invoice cannot lock already-linked accrual/expense |
| 21 | Edit draft invoice without changing source expenses | Integration | Source `wage_accruals` / `expenses` remain unchanged |
| 22 | Validate dashboard date filters | Integration | Period metrics filter by date range; point-in-time metrics compute as of reporting end date |
| 23 | Verify worker payment allocations | Integration | Sum of allocations strictly equals payment amount |
| 24 | Verify PDF and Excel reports | Integration | Valid PDF binary (`%PDF-`) and readable ExcelJS workbook (`XLSX`) with expected totals |
| 25 | Verify database backup & restoration | Integration / Script | Encrypted `pg_dump` -> decrypt -> restore into clean DB -> row counts & checksums match |
| 26 | Concurrent submissions safety | Integration | Parallel `Promise.all` attendance/payment requests never create duplicate accruals or over-allocated payments |
| 27 | Reporting date boundaries & company timezone (`Asia/Kolkata`) | Unit + Integration | `23:30 IST` vs `00:30 IST` boundary maps to correct local calendar date |
| 28 | End-to-End Critical Path | E2E (Playwright) | Register org -> create project -> register worker -> mark attendance -> record partial payment -> generate invoice |
