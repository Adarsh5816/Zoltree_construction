-- Zoltree SiteBooks: Database-level Financial Integrity & Anti-Deletion Safeguards
-- Protects money, calculations, customer records, and audit trails directly in PostgreSQL.

-- 1. Financial & Quantity CHECK Constraints
ALTER TABLE "attendance_records"
  ADD CONSTRAINT "chk_attendance_units_non_negative" CHECK ("unitsMilli" >= 0),
  ADD CONSTRAINT "chk_attendance_rate_non_negative" CHECK ("wageRateSnapshotMinor" >= 0),
  ADD CONSTRAINT "chk_attendance_ot_non_negative" CHECK ("overtimeHoursCenti" >= 0 AND "overtimeRateSnapshotMinor" >= 0),
  ADD CONSTRAINT "chk_attendance_allowance_non_negative" CHECK ("allowanceMinor" >= 0);

ALTER TABLE "wage_accruals"
  ADD CONSTRAINT "chk_wage_accrual_non_negative" CHECK ("baseWageMinor" >= 0 AND "overtimeWageMinor" >= 0 AND "allowanceMinor" >= 0 AND "totalWageMinor" >= 0);

ALTER TABLE "group_labour_expenses"
  ADD CONSTRAINT "chk_group_labour_positive" CHECK ("headcount" > 0 AND "totalAmountMinor" > 0);

ALTER TABLE "worker_payments"
  ADD CONSTRAINT "chk_worker_payment_positive" CHECK ("amountMinor" > 0);

ALTER TABLE "worker_payment_allocations"
  ADD CONSTRAINT "chk_worker_payment_alloc_positive" CHECK ("allocatedAmountMinor" > 0);

ALTER TABLE "expenses"
  ADD CONSTRAINT "chk_expense_amounts_valid" CHECK ("totalAmountMinor" >= 0 AND "paidAmountMinor" >= 0 AND "paidAmountMinor" <= "totalAmountMinor");

ALTER TABLE "expense_items"
  ADD CONSTRAINT "chk_expense_item_non_negative" CHECK ("quantity" > 0 AND "unitPriceMinor" >= 0 AND "lineTotalMinor" >= 0);

ALTER TABLE "payments"
  ADD CONSTRAINT "chk_payment_positive" CHECK ("amountMinor" > 0);

ALTER TABLE "payment_allocations"
  ADD CONSTRAINT "chk_payment_alloc_positive" CHECK ("allocatedAmountMinor" > 0);

ALTER TABLE "invoices"
  ADD CONSTRAINT "chk_invoice_amounts_non_negative" CHECK (
    "subtotalMinor" >= 0 AND
    "taxableAmountMinor" >= 0 AND
    "totalAmountMinor" >= 0 AND
    "advanceAppliedMinor" >= 0 AND
    "amountPaidMinor" >= 0 AND
    "balanceDueMinor" >= 0
  );

-- 2. Prevent hard deletion of authoritative financial & audit records at DB engine level
CREATE OR REPLACE FUNCTION zoltree_prevent_financial_delete()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Zoltree Financial Integrity Guard: DELETE is forbidden on table "%". Use controlled reversal or adjustment.', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_no_delete_audit_logs
  BEFORE DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION zoltree_prevent_financial_delete();

CREATE TRIGGER trg_no_delete_attendance_approvals
  BEFORE DELETE ON "attendance_approvals"
  FOR EACH ROW EXECUTE FUNCTION zoltree_prevent_financial_delete();

CREATE TRIGGER trg_no_delete_wage_accruals
  BEFORE DELETE ON "wage_accruals"
  FOR EACH ROW EXECUTE FUNCTION zoltree_prevent_financial_delete();

CREATE TRIGGER trg_no_delete_worker_payments
  BEFORE DELETE ON "worker_payments"
  FOR EACH ROW EXECUTE FUNCTION zoltree_prevent_financial_delete();

CREATE TRIGGER trg_no_delete_expenses
  BEFORE DELETE ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION zoltree_prevent_financial_delete();

CREATE TRIGGER trg_no_delete_payments
  BEFORE DELETE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION zoltree_prevent_financial_delete();

CREATE TRIGGER trg_no_delete_invoices
  BEFORE DELETE ON "invoices"
  FOR EACH ROW EXECUTE FUNCTION zoltree_prevent_financial_delete();

-- 3. Prevent tampering with audit_logs rows or issued invoice totals/snapshots
CREATE OR REPLACE FUNCTION zoltree_prevent_audit_update()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Zoltree Audit Guard: UPDATE is forbidden on immutable table "%".', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_immutable_audit_logs
  BEFORE UPDATE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION zoltree_prevent_audit_update();

CREATE TRIGGER trg_immutable_attendance_approvals
  BEFORE UPDATE ON "attendance_approvals"
  FOR EACH ROW EXECUTE FUNCTION zoltree_prevent_audit_update();

CREATE OR REPLACE FUNCTION zoltree_protect_issued_invoice()
RETURNS trigger AS $$
BEGIN
  IF OLD."status" <> 'DRAFT' THEN
    IF NEW."subtotalMinor" <> OLD."subtotalMinor"
      OR NEW."totalAmountMinor" <> OLD."totalAmountMinor"
      OR NEW."issuedSnapshotJson"::text IS DISTINCT FROM OLD."issuedSnapshotJson"::text THEN
      RAISE EXCEPTION 'Zoltree Invoice Guard: Cannot mutate subtotal, total, or snapshot of a non-DRAFT invoice.'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_protect_issued_invoice
  BEFORE UPDATE ON "invoices"
  FOR EACH ROW EXECUTE FUNCTION zoltree_protect_issued_invoice();
