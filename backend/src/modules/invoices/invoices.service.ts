import { InvoiceItemSourceType, InvoiceMarkupType, PaymentMethod, Prisma } from '@prisma/client';
import {
  calculateInvoiceTotals,
  formatMinorToMajor,
  getOrgDateString,
  parseDateStrToUtcMidnight,
  parseDecimalToScaledInt,
  parseMajorToMinor,
  roundHalfUp,
  sumMinor,
} from '@zoltree/shared';
import { prisma } from '../../infrastructure/prisma.js';
import { decryptSensitive } from '../../infrastructure/crypto.js';
import { AppError } from '../../infrastructure/errors.js';
import { auditFromContext, recordAuditLog } from '../../infrastructure/audit.js';
import { assertProjectAccess, RequestContext } from '../../middleware/auth.js';

export const invoicesService = {
  async getEligibleSources(ctx: RequestContext, projectId: string, fromStr: string, toStr: string) {
    assertProjectAccess(ctx, projectId);
    const from = parseDateStrToUtcMidnight(fromStr);
    const to = parseDateStrToUtcMidnight(toStr);

    const [wageAccruals, groupLabour, expenses] = await Promise.all([
      prisma.wageAccrual.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          status: 'ACTIVE',
          accrualDate: { gte: from, lte: to },
          invoiceLinks: { none: { isActive: true } },
        },
        include: {
          worker: { include: { category: true } },
          attendanceRecord: { select: { unitsMilli: true } },
        },
        orderBy: { accrualDate: 'asc' },
      }),
      prisma.groupLabourExpense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          status: 'APPROVED',
          expenseDate: { gte: from, lte: to },
          invoiceLinks: { none: { isActive: true } },
        },
        include: { category: true },
        orderBy: { expenseDate: 'asc' },
      }),
      prisma.expense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          status: 'ACTIVE',
          purchaseDate: { gte: from, lte: to },
          invoiceLinks: { none: { isActive: true } },
        },
        include: { vendor: true, items: true },
        orderBy: { purchaseDate: 'asc' },
      }),
    ]);

    return {
      wageAccruals,
      groupLabour,
      expenses,
      totals: {
        individualLabourMinor: sumMinor(wageAccruals.map((w) => w.totalWageMinor)),
        groupLabourMinor: sumMinor(groupLabour.map((g) => g.totalAmountMinor)),
        purchaseMinor: sumMinor(expenses.map((e) => e.totalAmountMinor)),
      },
    };
  },

  async createDraftInvoice(
    ctx: RequestContext,
    projectId: string,
    input: {
      billingPeriodStart: string;
      billingPeriodEnd: string;
      wageAccrualIds?: string[];
      groupLabourIds?: string[];
      expenseIds?: string[];
      customItems?: Array<{
        description: string;
        quantity?: string | number;
        unit?: string;
        unitPriceMajor: string | number;
      }>;
      serviceChargeBps?: number;
      markupType?: InvoiceMarkupType;
      markupValueMajorOrBps?: string | number;
      discountMajor?: string | number;
      gstRateBps?: number;
      isInterstateGst?: boolean;
      advanceAppliedMajor?: string | number;
      paymentTerms?: string;
      dueDate?: string;
      notes?: string;
    }
  ) {
    assertProjectAccess(ctx, projectId);
    const exp = ctx.minorUnitExponent;

    return prisma.$transaction(async (tx) => {
      const project = await tx.project.findFirst({
        where: { id: projectId, organizationId: ctx.organizationId! },
      });
      if (!project) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');

      const org = await tx.organization.update({
        where: { id: ctx.organizationId! },
        data: { invoiceNextSeq: { increment: 1 } },
      });
      const invoiceNumber = `${org.invoicePrefix}-${String(org.invoiceNextSeq - 1).padStart(4, '0')}`;

      const accruals = input.wageAccrualIds?.length
        ? await tx.wageAccrual.findMany({
            where: {
              organizationId: ctx.organizationId!,
              projectId,
              id: { in: input.wageAccrualIds },
              status: 'ACTIVE',
            },
            include: { worker: { include: { category: true } } },
          })
        : [];

      const grpExpenses = input.groupLabourIds?.length
        ? await tx.groupLabourExpense.findMany({
            where: {
              organizationId: ctx.organizationId!,
              projectId,
              id: { in: input.groupLabourIds },
              status: 'APPROVED',
            },
            include: { category: true },
          })
        : [];

      const purchases = input.expenseIds?.length
        ? await tx.expense.findMany({
            where: {
              organizationId: ctx.organizationId!,
              projectId,
              id: { in: input.expenseIds },
              status: 'ACTIVE',
            },
            include: { items: true, vendor: true },
          })
        : [];

      const invoiceItemsData: Array<{
        organizationId: string;
        sourceType: InvoiceItemSourceType;
        description: string;
        quantity: Prisma.Decimal;
        unit: string;
        unitPriceMinor: bigint;
        lineTotalMinor: bigint;
        sortOrder: number;
      }> = [];

      let sortOrder = 0;

      if (accruals.length > 0) {
        const indivTotal = sumMinor(accruals.map((a) => a.totalWageMinor));
        invoiceItemsData.push({
          organizationId: ctx.organizationId!,
          sourceType: 'INDIVIDUAL_LABOUR',
          description: `Site Labour (${accruals.length} worker-entries, ${input.billingPeriodStart} to ${input.billingPeriodEnd})`,
          quantity: new Prisma.Decimal(1),
          unit: 'lot',
          unitPriceMinor: indivTotal,
          lineTotalMinor: indivTotal,
          sortOrder: sortOrder++,
        });
      }

      for (const g of grpExpenses) {
        invoiceItemsData.push({
          organizationId: ctx.organizationId!,
          sourceType: 'GROUP_LABOUR',
          description: `Group Labour — ${g.category.name} (${g.headcount} workers on ${g.expenseDate.toISOString().slice(0, 10)})`,
          quantity: new Prisma.Decimal(g.headcount),
          unit: 'workers',
          unitPriceMinor: g.ratePerHeadMinor ?? roundHalfUp(g.totalAmountMinor, BigInt(g.headcount)),
          lineTotalMinor: g.totalAmountMinor,
          sortOrder: sortOrder++,
        });
      }

      for (const e of purchases) {
        const itemSummary = e.items.map((i) => i.itemName).slice(0, 3).join(', ');
        invoiceItemsData.push({
          organizationId: ctx.organizationId!,
          sourceType: 'PURCHASE',
          description: `Materials / Expense (${e.expenseRefNo}): ${itemSummary}`,
          quantity: new Prisma.Decimal(1),
          unit: 'bill',
          unitPriceMinor: e.totalAmountMinor,
          lineTotalMinor: e.totalAmountMinor,
          sortOrder: sortOrder++,
        });
      }

      for (const ci of input.customItems ?? []) {
        const qtyMilli = ci.quantity !== undefined ? parseDecimalToScaledInt(ci.quantity, 3) : 1000;
        const unitPriceMinor = parseMajorToMinor(ci.unitPriceMajor, exp);
        const lineTotalMinor = roundHalfUp(unitPriceMinor * BigInt(qtyMilli), 1000n);
        invoiceItemsData.push({
          organizationId: ctx.organizationId!,
          sourceType: 'CUSTOM',
          description: ci.description.trim(),
          quantity: new Prisma.Decimal((qtyMilli / 1000).toFixed(3)),
          unit: ci.unit?.trim() || 'unit',
          unitPriceMinor,
          lineTotalMinor,
          sortOrder: sortOrder++,
        });
      }

      const markupType = input.markupType ?? 'NONE';
      const markupValue =
        markupType === 'PERCENTAGE'
          ? BigInt(Number(input.markupValueMajorOrBps ?? 0))
          : markupType === 'FIXED'
            ? parseMajorToMinor(input.markupValueMajorOrBps ?? 0, exp)
            : 0n;

      const totals = calculateInvoiceTotals({
        lineTotalsMinor: invoiceItemsData.map((i) => i.lineTotalMinor),
        serviceChargeBps: input.serviceChargeBps ?? org.defaultServiceChargeBps,
        markupType,
        markupValue,
        discountMinor: input.discountMajor ? parseMajorToMinor(input.discountMajor, exp) : 0n,
        gstRateBps: input.gstRateBps ?? org.defaultGstBps,
        isInterstateGst: input.isInterstateGst ?? false,
        advanceAppliedMinor: input.advanceAppliedMajor
          ? parseMajorToMinor(input.advanceAppliedMajor, exp)
          : 0n,
        amountPaidMinor: 0n,
      });

      const invoice = await tx.invoice.create({
        data: {
          organizationId: ctx.organizationId!,
          projectId,
          clientId: project.clientId,
          invoiceNumber,
          billingPeriodStart: parseDateStrToUtcMidnight(input.billingPeriodStart),
          billingPeriodEnd: parseDateStrToUtcMidnight(input.billingPeriodEnd),
          dueDate: input.dueDate ? parseDateStrToUtcMidnight(input.dueDate) : null,
          status: 'DRAFT',
          subtotalMinor: totals.subtotalMinor,
          serviceChargeBps: input.serviceChargeBps ?? org.defaultServiceChargeBps,
          serviceChargeMinor: totals.serviceChargeMinor,
          markupType,
          markupValue,
          markupMinor: totals.markupMinor,
          discountMinor: totals.discountMinor,
          taxableAmountMinor: totals.taxableAmountMinor,
          gstRateBps: input.gstRateBps ?? org.defaultGstBps,
          isInterstateGst: input.isInterstateGst ?? false,
          cgstMinor: totals.cgstMinor,
          sgstMinor: totals.sgstMinor,
          igstMinor: totals.igstMinor,
          totalAmountMinor: totals.totalAmountMinor,
          advanceAppliedMinor: totals.advanceAppliedMinor,
          balanceDueMinor: totals.balanceDueMinor,
          paymentTerms: input.paymentTerms ?? org.invoiceTerms,
          notes: input.notes ?? null,
          createdById: ctx.userId,
          items: { create: invoiceItemsData },
        },
        include: { items: true },
      });

      // Lock source expense links atomically (unique (organizationId, activeLinkKey) prevents double billing)
      const linksData = [
        ...accruals.map((a) => ({
          organizationId: ctx.organizationId!,
          invoiceId: invoice.id,
          sourceType: 'WAGE_ACCRUAL' as const,
          wageAccrualId: a.id,
          activeLinkKey: `WAGE_ACCRUAL:${a.id}`,
          allocatedAmountMinor: a.totalWageMinor,
          isActive: true,
        })),
        ...grpExpenses.map((g) => ({
          organizationId: ctx.organizationId!,
          invoiceId: invoice.id,
          sourceType: 'GROUP_LABOUR' as const,
          groupLabourExpenseId: g.id,
          activeLinkKey: `GROUP_LABOUR:${g.id}`,
          allocatedAmountMinor: g.totalAmountMinor,
          isActive: true,
        })),
        ...purchases.map((e) => ({
          organizationId: ctx.organizationId!,
          invoiceId: invoice.id,
          sourceType: 'PURCHASE_EXPENSE' as const,
          expenseId: e.id,
          activeLinkKey: `PURCHASE_EXPENSE:${e.id}`,
          allocatedAmountMinor: e.totalAmountMinor,
          isActive: true,
        })),
      ];

      if (linksData.length > 0) {
        await tx.invoiceExpenseLink.createMany({ data: linksData });
      }

      await recordAuditLog(
        auditFromContext(ctx, 'INVOICE_DRAFT_CREATED', 'Invoice', invoice.id, {
          invoiceNumber,
          projectId,
          totalAmountMinor: totals.totalAmountMinor,
        }),
        tx
      );

      return invoice;
    });
  },

  /**
   * Edits draft invoice line items/charges without ever mutating source attendance wages or purchase expenses.
   */
  async updateDraftInvoice(
    ctx: RequestContext,
    invoiceId: string,
    input: {
      items?: Array<{
        sourceType?: InvoiceItemSourceType;
        description: string;
        quantity?: string | number;
        unit?: string;
        unitPriceMajor: string | number;
      }>;
      serviceChargeBps?: number;
      markupType?: InvoiceMarkupType;
      markupValueMajorOrBps?: string | number;
      discountMajor?: string | number;
      gstRateBps?: number;
      isInterstateGst?: boolean;
      advanceAppliedMajor?: string | number;
      paymentTerms?: string;
      dueDate?: string;
      notes?: string;
    }
  ) {
    const exp = ctx.minorUnitExponent;
    return prisma.$transaction(async (tx) => {
      const existing = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.organizationId! },
        include: { items: true },
      });
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Invoice not found');
      assertProjectAccess(ctx, existing.projectId);
      if (existing.status !== 'DRAFT') {
        throw new AppError(409, 'INVOICE_IMMUTABLE', 'Only DRAFT invoices can be edited directly');
      }

      let lineTotalsMinor = existing.items.map((i) => i.lineTotalMinor);

      if (input.items) {
        await tx.invoiceItem.deleteMany({ where: { invoiceId: existing.id } });
        const newItems = input.items.map((it, idx) => {
          const qtyMilli = it.quantity !== undefined ? parseDecimalToScaledInt(it.quantity, 3) : 1000;
          const unitPriceMinor = parseMajorToMinor(it.unitPriceMajor, exp);
          const lineTotalMinor = roundHalfUp(unitPriceMinor * BigInt(qtyMilli), 1000n);
          return {
            organizationId: ctx.organizationId!,
            invoiceId: existing.id,
            sourceType: it.sourceType ?? 'CUSTOM',
            description: it.description.trim(),
            quantity: new Prisma.Decimal((qtyMilli / 1000).toFixed(3)),
            unit: it.unit?.trim() || 'unit',
            unitPriceMinor,
            lineTotalMinor,
            sortOrder: idx,
          };
        });
        await tx.invoiceItem.createMany({ data: newItems });
        lineTotalsMinor = newItems.map((i) => i.lineTotalMinor);
      }

      const markupType = input.markupType ?? existing.markupType;
      const markupValue =
        input.markupValueMajorOrBps !== undefined
          ? markupType === 'PERCENTAGE'
            ? BigInt(Number(input.markupValueMajorOrBps))
            : markupType === 'FIXED'
              ? parseMajorToMinor(input.markupValueMajorOrBps, exp)
              : 0n
          : existing.markupValue;

      const totals = calculateInvoiceTotals({
        lineTotalsMinor,
        serviceChargeBps: input.serviceChargeBps ?? existing.serviceChargeBps,
        markupType,
        markupValue,
        discountMinor:
          input.discountMajor !== undefined
            ? parseMajorToMinor(input.discountMajor, exp)
            : existing.discountMinor,
        gstRateBps: input.gstRateBps ?? existing.gstRateBps,
        isInterstateGst: input.isInterstateGst ?? existing.isInterstateGst,
        advanceAppliedMinor:
          input.advanceAppliedMajor !== undefined
            ? parseMajorToMinor(input.advanceAppliedMajor, exp)
            : existing.advanceAppliedMinor,
        amountPaidMinor: existing.amountPaidMinor,
      });

      return tx.invoice.update({
        where: { id: existing.id },
        data: {
          subtotalMinor: totals.subtotalMinor,
          serviceChargeBps: input.serviceChargeBps ?? existing.serviceChargeBps,
          serviceChargeMinor: totals.serviceChargeMinor,
          markupType,
          markupValue,
          markupMinor: totals.markupMinor,
          discountMinor: totals.discountMinor,
          taxableAmountMinor: totals.taxableAmountMinor,
          gstRateBps: input.gstRateBps ?? existing.gstRateBps,
          isInterstateGst: input.isInterstateGst ?? existing.isInterstateGst,
          cgstMinor: totals.cgstMinor,
          sgstMinor: totals.sgstMinor,
          igstMinor: totals.igstMinor,
          totalAmountMinor: totals.totalAmountMinor,
          advanceAppliedMinor: totals.advanceAppliedMinor,
          balanceDueMinor: totals.balanceDueMinor,
          paymentTerms: input.paymentTerms ?? existing.paymentTerms,
          dueDate: input.dueDate ? parseDateStrToUtcMidnight(input.dueDate) : existing.dueDate,
          notes: input.notes ?? existing.notes,
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
    });
  },

  async issueInvoice(ctx: RequestContext, invoiceId: string) {
    return prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.organizationId! },
        include: { items: { orderBy: { sortOrder: 'asc' } }, project: true, organization: true },
      });
      if (!inv) throw new AppError(404, 'NOT_FOUND', 'Invoice not found');
      assertProjectAccess(ctx, inv.projectId);
      if (inv.status !== 'DRAFT') {
        throw new AppError(409, 'ALREADY_ISSUED', 'Invoice is not in DRAFT state');
      }

      const todayStr = getOrgDateString(new Date(), ctx.timezone);
      const issueDate = parseDateStrToUtcMidnight(todayStr);
      const nextStatus = inv.balanceDueMinor === 0n ? 'PAID' : 'ISSUED';

      const snapshot = {
        invoiceNumber: inv.invoiceNumber,
        issueDate: todayStr,
        projectName: inv.project.name,
        subtotalMinor: inv.subtotalMinor.toString(),
        serviceChargeMinor: inv.serviceChargeMinor.toString(),
        markupMinor: inv.markupMinor.toString(),
        discountMinor: inv.discountMinor.toString(),
        taxableAmountMinor: inv.taxableAmountMinor.toString(),
        cgstMinor: inv.cgstMinor.toString(),
        sgstMinor: inv.sgstMinor.toString(),
        igstMinor: inv.igstMinor.toString(),
        totalAmountMinor: inv.totalAmountMinor.toString(),
        advanceAppliedMinor: inv.advanceAppliedMinor.toString(),
        items: inv.items.map((i) => ({
          description: i.description,
          quantity: i.quantity.toString(),
          unit: i.unit,
          unitPriceMinor: i.unitPriceMinor.toString(),
          lineTotalMinor: i.lineTotalMinor.toString(),
        })),
      };

      const issued = await tx.invoice.update({
        where: { id: inv.id },
        data: {
          status: nextStatus,
          issueDate,
          issuedById: ctx.userId,
          issuedAt: new Date(),
          issuedSnapshotJson: snapshot,
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });

      await recordAuditLog(
        auditFromContext(ctx, 'INVOICE_ISSUED', 'Invoice', inv.id, {
          invoiceNumber: inv.invoiceNumber,
          totalAmountMinor: inv.totalAmountMinor,
        }),
        tx
      );
      return issued;
    });
  },

  async recordInvoicePayment(
    ctx: RequestContext,
    invoiceId: string,
    input: {
      paymentDate: string;
      amountMajor: string | number;
      paymentMethod: PaymentMethod;
      transactionRef?: string;
      notes?: string;
    }
  ) {
    const amountMinor = parseMajorToMinor(input.amountMajor, ctx.minorUnitExponent);
    if (amountMinor <= 0n) throw new AppError(400, 'INVALID_AMOUNT', 'Amount must be positive');

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM invoices WHERE id = ${invoiceId} AND "organizationId" = ${ctx.organizationId!} FOR UPDATE
      `;
      if (locked.length === 0) throw new AppError(404, 'NOT_FOUND', 'Invoice not found');

      const inv = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!inv || inv.status === 'DRAFT' || inv.status === 'CANCELLED') {
        throw new AppError(409, 'INVALID_INVOICE_STATE', 'Payments can only be recorded on issued invoices');
      }
      assertProjectAccess(ctx, inv.projectId);
      if (amountMinor > inv.balanceDueMinor) {
        throw new AppError(400, 'EXCEEDS_BALANCE_DUE', 'Payment exceeds invoice balance due');
      }

      const org = await tx.organization.update({
        where: { id: ctx.organizationId! },
        data: { paymentNextSeq: { increment: 1 } },
        select: { paymentNextSeq: true },
      });
      const paymentRefNo = `INV-PAY-${String(org.paymentNextSeq - 1).padStart(4, '0')}`;

      const payment = await tx.payment.create({
        data: {
          organizationId: ctx.organizationId!,
          projectId: inv.projectId,
          direction: 'INFLOW_INVOICE',
          clientId: inv.clientId,
          paymentRefNo,
          paymentDate: parseDateStrToUtcMidnight(input.paymentDate),
          amountMinor,
          paymentMethod: input.paymentMethod,
          transactionRef: input.transactionRef?.trim() || null,
          notes: input.notes?.trim() || `Payment for ${inv.invoiceNumber}`,
          createdById: ctx.userId,
        },
      });

      await tx.paymentAllocation.create({
        data: {
          organizationId: ctx.organizationId!,
          paymentId: payment.id,
          projectId: inv.projectId,
          invoiceId: inv.id,
          allocatedAmountMinor: amountMinor,
        },
      });

      const newPaid = inv.amountPaidMinor + amountMinor;
      const newBalance = inv.balanceDueMinor - amountMinor;
      const newStatus = newBalance === 0n ? 'PAID' : 'PARTIALLY_PAID';

      const updatedInvoice = await tx.invoice.update({
        where: { id: inv.id },
        data: { amountPaidMinor: newPaid, balanceDueMinor: newBalance, status: newStatus },
      });

      await recordAuditLog(
        auditFromContext(ctx, 'INVOICE_PAYMENT_RECORDED', 'Invoice', inv.id, {
          paymentRefNo,
          amountMinor,
          newStatus,
        }),
        tx
      );
      return { invoice: updatedInvoice, payment };
    });
  },

  async cancelInvoice(ctx: RequestContext, invoiceId: string) {
    return prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.organizationId! },
      });
      if (!inv) throw new AppError(404, 'NOT_FOUND', 'Invoice not found');
      assertProjectAccess(ctx, inv.projectId);
      if (inv.amountPaidMinor > 0n) {
        throw new AppError(409, 'HAS_PAYMENTS', 'Cannot cancel an invoice with recorded payments');
      }

      await tx.invoiceExpenseLink.updateMany({
        where: { invoiceId: inv.id },
        data: { isActive: false, activeLinkKey: null },
      });

      const cancelled = await tx.invoice.update({
        where: { id: inv.id },
        data: { status: 'CANCELLED' },
      });

      await recordAuditLog(
        auditFromContext(ctx, 'INVOICE_CANCELLED', 'Invoice', inv.id, {
          invoiceNumber: inv.invoiceNumber,
        }),
        tx
      );
      return cancelled;
    });
  },

  async buildInvoicePdfHtml(ctx: RequestContext, invoiceId: string): Promise<{ html: string; fileName: string }> {
    const inv = await prisma.invoice.findFirst({
      where: { id: invoiceId, organizationId: ctx.organizationId! },
      include: {
        organization: true,
        project: true,
        client: true,
        items: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!inv) throw new AppError(404, 'NOT_FOUND', 'Invoice not found');
    assertProjectAccess(ctx, inv.projectId);

    const fmt = (v: bigint) =>
      formatMinorToMajor(v, inv.organization.currency, inv.organization.minorUnitExponent);
    const bankAcc = inv.organization.bankAccountNoEnc
      ? decryptSensitive(inv.organization.bankAccountNoEnc)
      : null;

    const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
body { font-family: Arial, sans-serif; color: #0f172a; padding: 28px; font-size: 13px; }
.banner { background: #0B1F3A; color: #fff; padding: 22px; border-radius: 8px; display: flex; justify-content: space-between; }
.accent { height: 4px; background: linear-gradient(90deg, #10B981, #0D9488); margin-bottom: 18px; border-radius: 2px; }
.grid { display: flex; justify-content: space-between; margin: 18px 0; gap: 20px; }
.box { border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px; flex: 1; }
table { width: 100%; border-collapse: collapse; margin-top: 14px; }
th { background: #0B1F3A; color: #fff; padding: 8px 10px; text-align: left; }
td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; }
.right { text-align: right; font-family: monospace; }
.totals { width: 320px; margin-left: auto; margin-top: 18px; }
</style></head>
<body>
  <div class="accent"></div>
  <div class="banner">
    <div>
      <h2 style="margin:0">${inv.organization.name}</h2>
      <div>${inv.organization.address ?? ''}</div>
      ${inv.organization.gstin ? `<div>GSTIN: ${inv.organization.gstin}</div>` : ''}
    </div>
    <div style="text-align:right">
      <h2 style="margin:0">TAX INVOICE</h2>
      <div><strong>${inv.invoiceNumber}</strong></div>
      <div>Status: ${inv.status}</div>
      <div>Date: ${inv.issueDate ? inv.issueDate.toISOString().slice(0, 10) : 'DRAFT'}</div>
    </div>
  </div>
  <div class="grid">
    <div class="box">
      <strong>Bill To:</strong><br/>
      ${inv.client?.name ?? inv.project.ownerName ?? 'Client'}<br/>
      ${inv.client?.address ?? inv.project.ownerAddress ?? ''}<br/>
      ${inv.client?.gstin ? `GSTIN: ${inv.client.gstin}` : ''}
    </div>
    <div class="box">
      <strong>Project:</strong> ${inv.project.name} (${inv.project.referenceNo})<br/>
      <strong>Billing Period:</strong> ${inv.billingPeriodStart.toISOString().slice(0, 10)} to ${inv.billingPeriodEnd.toISOString().slice(0, 10)}<br/>
      ${inv.dueDate ? `<strong>Due Date:</strong> ${inv.dueDate.toISOString().slice(0, 10)}` : ''}
    </div>
  </div>
  <table>
    <thead><tr><th>#</th><th>Description</th><th class="right">Qty</th><th>Unit</th><th class="right">Rate</th><th class="right">Amount</th></tr></thead>
    <tbody>
      ${inv.items.map((it, idx) => `<tr><td>${idx + 1}</td><td>${it.description}</td><td class="right">${it.quantity.toString()}</td><td>${it.unit}</td><td class="right">${fmt(it.unitPriceMinor)}</td><td class="right">${fmt(it.lineTotalMinor)}</td></tr>`).join('')}
    </tbody>
  </table>
  <table class="totals">
    <tr><td>Subtotal</td><td class="right">${fmt(inv.subtotalMinor)}</td></tr>
    ${inv.serviceChargeMinor > 0n ? `<tr><td>Service Charge</td><td class="right">${fmt(inv.serviceChargeMinor)}</td></tr>` : ''}
    ${inv.markupMinor > 0n ? `<tr><td>Contractor Markup</td><td class="right">${fmt(inv.markupMinor)}</td></tr>` : ''}
    ${inv.discountMinor > 0n ? `<tr><td>Discount</td><td class="right">-${fmt(inv.discountMinor)}</td></tr>` : ''}
    <tr><td>Taxable Amount</td><td class="right">${fmt(inv.taxableAmountMinor)}</td></tr>
    ${inv.cgstMinor > 0n ? `<tr><td>CGST</td><td class="right">${fmt(inv.cgstMinor)}</td></tr><tr><td>SGST</td><td class="right">${fmt(inv.sgstMinor)}</td></tr>` : ''}
    ${inv.igstMinor > 0n ? `<tr><td>IGST</td><td class="right">${fmt(inv.igstMinor)}</td></tr>` : ''}
    <tr><th>Grand Total</th><th class="right">${fmt(inv.totalAmountMinor)}</th></tr>
    ${inv.advanceAppliedMinor > 0n ? `<tr><td>Advance Applied</td><td class="right">-${fmt(inv.advanceAppliedMinor)}</td></tr>` : ''}
    <tr><td>Paid</td><td class="right">${fmt(inv.amountPaidMinor)}</td></tr>
    <tr><th>Balance Due</th><th class="right">${fmt(inv.balanceDueMinor)}</th></tr>
  </table>
  ${inv.organization.bankName ? `<div class="box" style="margin-top:20px"><strong>Bank Details:</strong> ${inv.organization.bankName} | A/C: ${bankAcc ?? ''} | IFSC: ${inv.organization.bankIfsc ?? ''}</div>` : ''}
  ${inv.paymentTerms ? `<p style="margin-top:12px"><strong>Terms:</strong> ${inv.paymentTerms}</p>` : ''}
</body>
</html>`;
    return { html, fileName: `${inv.invoiceNumber}.pdf` };
  },
};
