import { PaymentMethod } from '@prisma/client';
import { parseDateStrToUtcMidnight, parseMajorToMinor, sumMinor } from '@zoltree/shared';
import { prisma } from '../../infrastructure/prisma.js';
import { AppError } from '../../infrastructure/errors.js';
import { auditFromContext, recordAuditLog } from '../../infrastructure/audit.js';
import { assertProjectAccess, RequestContext } from '../../middleware/auth.js';

export const accountsService = {
  async getProjectAccounts(ctx: RequestContext, projectId: string, options?: { asOfDate?: string }) {
    assertProjectAccess(ctx, projectId);
    const project = await prisma.project.findFirst({
      where: { id: projectId, organizationId: ctx.organizationId! },
      include: { client: true },
    });
    if (!project) throw new AppError(404, 'NOT_FOUND', 'Project not found');

    const dateFilter = options?.asOfDate
      ? { lte: parseDateStrToUtcMidnight(options.asOfDate) }
      : undefined;

    const [
      wageAccruals,
      groupLabour,
      expenses,
      workerPaymentAllocs,
      generalPayments,
      invoices,
    ] = await Promise.all([
      prisma.wageAccrual.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          status: 'ACTIVE',
          ...(dateFilter ? { accrualDate: dateFilter } : {}),
        },
        select: { totalWageMinor: true },
      }),
      prisma.groupLabourExpense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          status: 'APPROVED',
          ...(dateFilter ? { expenseDate: dateFilter } : {}),
        },
        select: { totalAmountMinor: true },
      }),
      prisma.expense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          status: 'ACTIVE',
          ...(dateFilter ? { purchaseDate: dateFilter } : {}),
        },
        select: { totalAmountMinor: true, paidAmountMinor: true },
      }),
      prisma.workerPaymentAllocation.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          workerPayment: {
            approvalStatus: 'APPROVED',
            ...(dateFilter ? { paymentDate: dateFilter } : {}),
          },
        },
        include: {
          workerPayment: {
            include: { worker: { select: { id: true, fullName: true, workerCode: true } } },
          },
        },
      }),
      prisma.payment.findMany({
        where: {
          organizationId: ctx.organizationId!,
          status: 'CONFIRMED',
          ...(dateFilter ? { paymentDate: dateFilter } : {}),
          OR: [
            { projectId },
            { allocations: { some: { projectId } } },
          ],
        },
        include: {
          vendor: { select: { id: true, name: true } },
          client: { select: { id: true, name: true } },
          allocations: { where: { projectId } },
        },
        orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
      }),
      prisma.invoice.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          status: { notIn: ['DRAFT', 'CANCELLED'] },
        },
        select: { totalAmountMinor: true, advanceAppliedMinor: true, amountPaidMinor: true, balanceDueMinor: true },
      }),
    ]);

    const individualLabourMinor = sumMinor(wageAccruals.map((a) => a.totalWageMinor));
    const groupLabourMinor = sumMinor(groupLabour.map((g) => g.totalAmountMinor));
    const incurredLabourMinor = individualLabourMinor + groupLabourMinor;
    const incurredPurchaseMinor = sumMinor(expenses.map((e) => e.totalAmountMinor));
    const totalIncurredExpenseMinor = incurredLabourMinor + incurredPurchaseMinor;

    const vendorPayableMinor = sumMinor(expenses.map((e) => e.totalAmountMinor - e.paidAmountMinor));

    let workerSettlementOutflowMinor = 0n;
    let workerAdvanceOutflowMinor = 0n;
    for (const alloc of workerPaymentAllocs) {
      const pType = alloc.workerPayment.paymentType;
      if (pType === 'WAGE_SETTLEMENT') workerSettlementOutflowMinor += alloc.allocatedAmountMinor;
      else if (pType === 'ADVANCE') workerAdvanceOutflowMinor += alloc.allocatedAmountMinor;
      else if (pType === 'REFUND_REVERSAL') workerSettlementOutflowMinor -= alloc.allocatedAmountMinor;
    }
    const labourPayableBalanceMinor = individualLabourMinor - workerSettlementOutflowMinor;

    let vendorCashOutflowMinor = 0n;
    let customerAdvancesReceivedMinor = 0n;
    let customerInvoiceReceiptsMinor = 0n;
    let refundInMinor = 0n;
    let refundOutMinor = 0n;

    for (const p of generalPayments) {
      const amt =
        p.allocations.length > 0
          ? sumMinor(p.allocations.map((a) => a.allocatedAmountMinor))
          : p.projectId === projectId
            ? p.amountMinor
            : 0n;

      if (p.direction === 'OUTFLOW_VENDOR') vendorCashOutflowMinor += amt;
      else if (p.direction === 'INFLOW_CUSTOMER_ADVANCE') customerAdvancesReceivedMinor += amt;
      else if (p.direction === 'INFLOW_INVOICE') customerInvoiceReceiptsMinor += amt;
      else if (p.direction === 'REFUND_IN') refundInMinor += amt;
      else if (p.direction === 'REFUND_OUT') refundOutMinor += amt;
    }

    const totalCustomerAdvanceAppliedMinor = sumMinor(invoices.map((i) => i.advanceAppliedMinor));
    const unappliedCustomerAdvanceMinor =
      customerAdvancesReceivedMinor - totalCustomerAdvanceAppliedMinor;

    const totalCashInflowMinor =
      customerAdvancesReceivedMinor + customerInvoiceReceiptsMinor + refundInMinor;
    const totalCashOutflowMinor =
      workerSettlementOutflowMinor + workerAdvanceOutflowMinor + vendorCashOutflowMinor + refundOutMinor;
    const projectCashBalanceMinor = totalCashInflowMinor - totalCashOutflowMinor;

    const totalInvoicedMinor = sumMinor(invoices.map((i) => i.totalAmountMinor));
    const outstandingInvoicesMinor = sumMinor(invoices.map((i) => i.balanceDueMinor));

    const transactions = [
      ...workerPaymentAllocs.map((a) => ({
        id: a.id,
        date: a.workerPayment.paymentDate,
        kind: a.workerPayment.paymentType,
        party: `${a.workerPayment.worker.fullName} (${a.workerPayment.worker.workerCode})`,
        referenceNo: a.workerPayment.paymentRefNo,
        method: a.workerPayment.paymentMethod,
        direction: 'OUTFLOW' as const,
        amountMinor: a.allocatedAmountMinor,
        notes: a.workerPayment.notes,
      })),
      ...generalPayments.map((p) => {
        const amt =
          p.allocations.length > 0
            ? sumMinor(p.allocations.map((a) => a.allocatedAmountMinor))
            : p.amountMinor;
        const isInflow =
          p.direction === 'INFLOW_CUSTOMER_ADVANCE' ||
          p.direction === 'INFLOW_INVOICE' ||
          p.direction === 'REFUND_IN';
        return {
          id: p.id,
          date: p.paymentDate,
          kind: p.direction,
          party: p.vendor?.name ?? p.client?.name ?? project.ownerName ?? 'Customer',
          referenceNo: p.paymentRefNo,
          method: p.paymentMethod,
          direction: isInflow ? ('INFLOW' as const) : ('OUTFLOW' as const),
          amountMinor: amt,
          notes: p.notes,
        };
      }),
    ].sort((a, b) => b.date.getTime() - a.date.getTime());

    return {
      project: {
        id: project.id,
        name: project.name,
        referenceNo: project.referenceNo,
        estimatedBudgetMinor: project.estimatedBudgetMinor,
        contractAmountMinor: project.contractAmountMinor,
      },
      summary: {
        incurredIndividualLabourMinor: individualLabourMinor,
        incurredGroupLabourMinor: groupLabourMinor,
        incurredLabourMinor,
        incurredPurchaseMinor,
        totalIncurredExpenseMinor,
        workerSettlementOutflowMinor,
        workerAdvanceOutflowMinor,
        vendorCashOutflowMinor,
        totalCashOutflowMinor,
        customerAdvancesReceivedMinor,
        unappliedCustomerAdvanceMinor,
        customerInvoiceReceiptsMinor,
        totalCashInflowMinor,
        projectCashBalanceMinor,
        labourPayableBalanceMinor,
        vendorPayableMinor,
        totalInvoicedMinor,
        outstandingInvoicesMinor,
      },
      transactions,
    };
  },

  async recordCustomerAdvance(
    ctx: RequestContext,
    projectId: string,
    input: {
      paymentDate: string;
      amountMajor: string | number;
      paymentMethod: PaymentMethod;
      transactionRef?: string;
      notes?: string;
    }
  ) {
    assertProjectAccess(ctx, projectId);
    const amountMinor = parseMajorToMinor(input.amountMajor, ctx.minorUnitExponent);
    if (amountMinor <= 0n) {
      throw new AppError(400, 'INVALID_AMOUNT', 'Customer advance must be positive');
    }

    return prisma.$transaction(async (tx) => {
      const project = await tx.project.findFirst({
        where: { id: projectId, organizationId: ctx.organizationId! },
      });
      if (!project) throw new AppError(404, 'NOT_FOUND', 'Project not found');

      const org = await tx.organization.update({
        where: { id: ctx.organizationId! },
        data: { paymentNextSeq: { increment: 1 } },
        select: { paymentNextSeq: true },
      });
      const paymentRefNo = `CA-${String(org.paymentNextSeq - 1).padStart(4, '0')}`;

      const payment = await tx.payment.create({
        data: {
          organizationId: ctx.organizationId!,
          projectId,
          direction: 'INFLOW_CUSTOMER_ADVANCE',
          clientId: project.clientId,
          paymentRefNo,
          paymentDate: parseDateStrToUtcMidnight(input.paymentDate),
          amountMinor,
          paymentMethod: input.paymentMethod,
          transactionRef: input.transactionRef?.trim() || null,
          notes: input.notes?.trim() || 'Customer advance received',
          createdById: ctx.userId,
        },
      });

      await recordAuditLog(
        auditFromContext(ctx, 'CUSTOMER_ADVANCE_RECORDED', 'Payment', payment.id, {
          projectId,
          paymentRefNo,
          amountMinor,
        }),
        tx
      );
      return payment;
    });
  },
};
