import { ExpenseCategory, ExpensePaymentStatus, PaymentMethod, Prisma } from '@prisma/client';
import {
  parseDateStrToUtcMidnight,
  parseDecimalToScaledInt,
  parseMajorToMinor,
  roundHalfUp,
  sumMinor,
} from '@zoltree/shared';
import { prisma } from '../../infrastructure/prisma.js';
import { AppError } from '../../infrastructure/errors.js';
import { auditFromContext, recordAuditLog } from '../../infrastructure/audit.js';
import { assertProjectAccess, RequestContext } from '../../middleware/auth.js';

export interface CreateExpenseInput {
  projectId: string;
  vendorId?: string;
  purchaseDate: string;
  category?: ExpenseCategory;
  isQuickEntry?: boolean;
  items: Array<{
    itemName: string;
    quantity?: string | number;
    unit?: string;
    unitPriceMajor?: string | number;
    lineTotalMajor?: string | number;
  }>;
  paymentStatus?: ExpensePaymentStatus;
  paidAmountMajor?: string | number;
  paymentMethod?: PaymentMethod;
  paymentSource?: string;
  transactionRef?: string;
  notes?: string;
}

export const purchasesService = {
  async listVendors(ctx: RequestContext, search?: string) {
    const vendors = await prisma.vendor.findMany({
      where: {
        organizationId: ctx.organizationId!,
        isActive: true,
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { contactPerson: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        expenses: {
          where: { status: 'ACTIVE' },
          select: { totalAmountMinor: true, paidAmountMinor: true },
        },
      },
      orderBy: { name: 'asc' },
    });

    return vendors.map((v) => {
      const totalBilledMinor = sumMinor(v.expenses.map((e) => e.totalAmountMinor));
      const totalPaidMinor = sumMinor(v.expenses.map((e) => e.paidAmountMinor));
      return {
        ...v,
        expenses: undefined,
        totalBilledMinor,
        totalPaidMinor,
        outstandingPayableMinor: totalBilledMinor - totalPaidMinor,
      };
    });
  },

  async createVendor(
    ctx: RequestContext,
    input: { name: string; contactPerson?: string; phone?: string; email?: string; gstin?: string; address?: string; notes?: string }
  ) {
    const vendor = await prisma.vendor.create({
      data: {
        organizationId: ctx.organizationId!,
        name: input.name.trim(),
        contactPerson: input.contactPerson?.trim() || null,
        phone: input.phone?.trim() || null,
        email: input.email?.trim() || null,
        gstin: input.gstin?.trim() || null,
        address: input.address?.trim() || null,
        notes: input.notes?.trim() || null,
      },
    });
    await recordAuditLog(auditFromContext(ctx, 'VENDOR_CREATED', 'Vendor', vendor.id, { name: vendor.name }));
    return vendor;
  },

  async listProjectExpenses(ctx: RequestContext, projectId: string, filters?: { from?: string; to?: string; vendorId?: string }) {
    assertProjectAccess(ctx, projectId);
    return prisma.expense.findMany({
      where: {
        organizationId: ctx.organizationId!,
        projectId,
        status: 'ACTIVE',
        ...(filters?.vendorId ? { vendorId: filters.vendorId } : {}),
        ...(filters?.from || filters?.to
          ? {
              purchaseDate: {
                ...(filters.from ? { gte: parseDateStrToUtcMidnight(filters.from) } : {}),
                ...(filters.to ? { lte: parseDateStrToUtcMidnight(filters.to) } : {}),
              },
            }
          : {}),
      },
      include: {
        vendor: { select: { id: true, name: true } },
        items: true,
      },
      orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }],
    });
  },

  async createExpense(ctx: RequestContext, input: CreateExpenseInput) {
    assertProjectAccess(ctx, input.projectId);
    if (input.items.length === 0) {
      throw new AppError(400, 'ITEMS_REQUIRED', 'At least one purchase item is required');
    }

    const exp = ctx.minorUnitExponent;
    const purchaseDate = parseDateStrToUtcMidnight(input.purchaseDate);

    const parsedItems = input.items.map((it) => {
      const qtyMilli = it.quantity !== undefined ? parseDecimalToScaledInt(it.quantity, 3) : 1000;
      if (qtyMilli <= 0) throw new AppError(400, 'INVALID_QTY', 'Quantity must be positive');

      let unitPriceMinor: bigint;
      let lineTotalMinor: bigint;

      if (it.lineTotalMajor !== undefined && it.lineTotalMajor !== '') {
        lineTotalMinor = parseMajorToMinor(it.lineTotalMajor, exp);
        unitPriceMinor =
          it.unitPriceMajor !== undefined && it.unitPriceMajor !== ''
            ? parseMajorToMinor(it.unitPriceMajor, exp)
            : roundHalfUp(lineTotalMinor * 1000n, BigInt(qtyMilli));
      } else if (it.unitPriceMajor !== undefined && it.unitPriceMajor !== '') {
        unitPriceMinor = parseMajorToMinor(it.unitPriceMajor, exp);
        lineTotalMinor = roundHalfUp(unitPriceMinor * BigInt(qtyMilli), 1000n);
      } else {
        throw new AppError(400, 'PRICE_REQUIRED', `Provide unit price or amount for ${it.itemName}`);
      }

      if (lineTotalMinor <= 0n) {
        throw new AppError(400, 'INVALID_AMOUNT', 'Item total must be positive');
      }

      return {
        itemName: it.itemName.trim(),
        quantity: new Prisma.Decimal((qtyMilli / 1000).toFixed(3)),
        unit: it.unit?.trim() || 'nos',
        unitPriceMinor,
        lineTotalMinor,
      };
    });

    const totalAmountMinor = sumMinor(parsedItems.map((i) => i.lineTotalMinor));
    const paymentStatus = input.paymentStatus ?? 'UNPAID';

    let initialPaidMinor = 0n;
    if (paymentStatus === 'PAID') {
      initialPaidMinor = totalAmountMinor;
    } else if (paymentStatus === 'PARTIALLY_PAID') {
      if (input.paidAmountMajor === undefined || input.paidAmountMajor === '') {
        throw new AppError(400, 'PAID_AMOUNT_REQUIRED', 'Paid amount is required for partial payment');
      }
      initialPaidMinor = parseMajorToMinor(input.paidAmountMajor, exp);
      if (initialPaidMinor <= 0n || initialPaidMinor >= totalAmountMinor) {
        throw new AppError(400, 'INVALID_PARTIAL_PAID', 'Partial paid amount must be between 0 and total');
      }
    }

    return prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({
        where: { id: ctx.organizationId! },
        data: {
          expenseNextSeq: { increment: 1 },
          ...(initialPaidMinor > 0n ? { paymentNextSeq: { increment: 1 } } : {}),
        },
        select: { expenseNextSeq: true, paymentNextSeq: true },
      });

      const expenseRefNo = `EXP-${String(org.expenseNextSeq - 1).padStart(4, '0')}`;
      const expense = await tx.expense.create({
        data: {
          organizationId: ctx.organizationId!,
          projectId: input.projectId,
          vendorId: input.vendorId ?? null,
          expenseRefNo,
          purchaseDate,
          category: input.category ?? 'MATERIALS',
          isQuickEntry: input.isQuickEntry ?? false,
          totalAmountMinor,
          paidAmountMinor: initialPaidMinor,
          paymentStatus,
          notes: input.notes?.trim() || null,
          sourceChannel: ctx.channel,
          createdById: ctx.userId,
          items: {
            create: parsedItems.map((pi) => ({
              organizationId: ctx.organizationId!,
              ...pi,
            })),
          },
        },
        include: { items: true, vendor: true },
      });

      if (initialPaidMinor > 0n) {
        const payRefNo = `PAY-${String(org.paymentNextSeq - 1).padStart(4, '0')}`;
        const pay = await tx.payment.create({
          data: {
            organizationId: ctx.organizationId!,
            projectId: input.projectId,
            direction: 'OUTFLOW_VENDOR',
            vendorId: input.vendorId ?? null,
            paymentRefNo: payRefNo,
            paymentDate: purchaseDate,
            amountMinor: initialPaidMinor,
            paymentMethod: input.paymentMethod ?? 'CASH',
            paymentSource: input.paymentSource?.trim() || null,
            transactionRef: input.transactionRef?.trim() || null,
            notes: `Purchase payment for ${expenseRefNo}`,
            createdById: ctx.userId,
          },
        });
        await tx.paymentAllocation.create({
          data: {
            organizationId: ctx.organizationId!,
            paymentId: pay.id,
            projectId: input.projectId,
            expenseId: expense.id,
            allocatedAmountMinor: initialPaidMinor,
          },
        });
      }

      await recordAuditLog(
        auditFromContext(ctx, 'PURCHASE_CREATED', 'Expense', expense.id, {
          expenseRefNo,
          totalAmountMinor,
          paymentStatus,
        }),
        tx
      );
      return expense;
    });
  },

  /**
   * Settles existing unpaid/partially paid purchase liabilities without duplicating expenses.
   */
  async recordVendorPayment(
    ctx: RequestContext,
    input: {
      vendorId: string;
      paymentDate: string;
      amountMajor: string | number;
      paymentMethod: PaymentMethod;
      paymentSource?: string;
      transactionRef?: string;
      expenseAllocations?: Array<{ expenseId: string; amountMajor: string | number }>;
      projectId?: string;
      notes?: string;
    }
  ) {
    const exp = ctx.minorUnitExponent;
    const amountMinor = parseMajorToMinor(input.amountMajor, exp);
    if (amountMinor <= 0n) {
      throw new AppError(400, 'INVALID_AMOUNT', 'Payment amount must be positive');
    }
    const paymentDate = parseDateStrToUtcMidnight(input.paymentDate);

    return prisma.$transaction(async (tx) => {
      const lockedVendor = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM vendors WHERE id = ${input.vendorId} AND "organizationId" = ${ctx.organizationId!} FOR UPDATE
      `;
      if (lockedVendor.length === 0) {
        throw new AppError(404, 'VENDOR_NOT_FOUND', 'Vendor not found');
      }

      const org = await tx.organization.update({
        where: { id: ctx.organizationId! },
        data: { paymentNextSeq: { increment: 1 } },
        select: { paymentNextSeq: true },
      });
      const paymentRefNo = `VP-${String(org.paymentNextSeq - 1).padStart(4, '0')}`;

      const unpaidExpenses = await tx.expense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          vendorId: input.vendorId,
          status: 'ACTIVE',
          paymentStatus: { in: ['UNPAID', 'PARTIALLY_PAID'] },
          ...(input.projectId ? { projectId: input.projectId } : {}),
        },
        orderBy: [{ purchaseDate: 'asc' }, { createdAt: 'asc' }],
      });

      const allocations: Array<{ projectId: string; expenseId: string; allocatedAmountMinor: bigint }> = [];

      if (input.expenseAllocations?.length) {
        let sum = 0n;
        for (const reqAlloc of input.expenseAllocations) {
          const target = unpaidExpenses.find((e) => e.id === reqAlloc.expenseId);
          if (!target) {
            throw new AppError(404, 'EXPENSE_NOT_FOUND', `Unpaid expense ${reqAlloc.expenseId} not found for vendor`);
          }
          assertProjectAccess(ctx, target.projectId);
          const slice = parseMajorToMinor(reqAlloc.amountMajor, exp);
          const remaining = target.totalAmountMinor - target.paidAmountMinor;
          if (slice <= 0n || slice > remaining) {
            throw new AppError(400, 'ALLOCATION_EXCEEDS_DUE', `Allocation exceeds remaining due on ${target.expenseRefNo}`);
          }
          sum += slice;
          allocations.push({ projectId: target.projectId, expenseId: target.id, allocatedAmountMinor: slice });
        }
        if (sum !== amountMinor) {
          throw new AppError(400, 'ALLOCATION_MISMATCH', 'Allocated slices must sum to payment amount');
        }
      } else {
        // FIFO settlement across unpaid vendor expenses
        let remainingPay = amountMinor;
        for (const e of unpaidExpenses) {
          if (remainingPay <= 0n) break;
          assertProjectAccess(ctx, e.projectId);
          const due = e.totalAmountMinor - e.paidAmountMinor;
          if (due <= 0n) continue;
          const take = remainingPay < due ? remainingPay : due;
          allocations.push({ projectId: e.projectId, expenseId: e.id, allocatedAmountMinor: take });
          remainingPay -= take;
        }
        if (remainingPay > 0n) {
          throw new AppError(
            400,
            'EXCEEDS_VENDOR_OUTSTANDING',
            'Payment amount exceeds total unpaid vendor expenses'
          );
        }
      }

      const distinctProject = new Set(allocations.map((a) => a.projectId));
      const payment = await tx.payment.create({
        data: {
          organizationId: ctx.organizationId!,
          projectId: distinctProject.size === 1 ? allocations[0].projectId : input.projectId ?? null,
          direction: 'OUTFLOW_VENDOR',
          vendorId: input.vendorId,
          paymentRefNo,
          paymentDate,
          amountMinor,
          paymentMethod: input.paymentMethod,
          paymentSource: input.paymentSource?.trim() || null,
          transactionRef: input.transactionRef?.trim() || null,
          notes: input.notes?.trim() || null,
          createdById: ctx.userId,
        },
      });

      for (const al of allocations) {
        await tx.paymentAllocation.create({
          data: {
            organizationId: ctx.organizationId!,
            paymentId: payment.id,
            projectId: al.projectId,
            expenseId: al.expenseId,
            allocatedAmountMinor: al.allocatedAmountMinor,
          },
        });

        const expRec = unpaidExpenses.find((e) => e.id === al.expenseId)!;
        const newPaid = expRec.paidAmountMinor + al.allocatedAmountMinor;
        const newStatus: ExpensePaymentStatus =
          newPaid >= expRec.totalAmountMinor ? 'PAID' : 'PARTIALLY_PAID';
        await tx.expense.update({
          where: { id: expRec.id },
          data: { paidAmountMinor: newPaid, paymentStatus: newStatus },
        });
      }

      await recordAuditLog(
        auditFromContext(ctx, 'VENDOR_PAYMENT_RECORDED', 'Payment', payment.id, {
          paymentRefNo,
          vendorId: input.vendorId,
          amountMinor,
        }),
        tx
      );

      return tx.payment.findUnique({
        where: { id: payment.id },
        include: { vendor: true, allocations: { include: { expense: true, project: true } } },
      });
    });
  },
};
