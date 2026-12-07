import {
  DateFilterPreset,
  enumerateDateRange,
  getDateRangeForPreset,
  getOrgDateString,
  getWeekBounds,
  parseDateStrToUtcMidnight,
  sumMinor,
} from '@zoltree/shared';
import { prisma } from '../../infrastructure/prisma.js';
import { assertProjectAccess, getProjectFilterForCtx, RequestContext } from '../../middleware/auth.js';
import { workersService } from '../workers/workers.service.js';

export const dashboardsService = {
  async getCompanyDashboard(
    ctx: RequestContext,
    params: { preset?: DateFilterPreset; from?: string; to?: string }
  ) {
    const preset: DateFilterPreset = params.preset ?? 'MONTHLY';
    const todayStr = getOrgDateString(new Date(), ctx.timezone);
    const range = getDateRangeForPreset(preset, ctx.timezone, {
      referenceDate: todayStr,
      customFrom: params.from,
      customTo: params.to,
    });

    const fromDate = parseDateStrToUtcMidnight(range.from);
    const toDate = parseDateStrToUtcMidnight(range.to);
    const todayDate = parseDateStrToUtcMidnight(todayStr);

    const projectFilter = getProjectFilterForCtx(ctx);
    const projects = await prisma.project.findMany({
      where: {
        organizationId: ctx.organizationId!,
        ...(projectFilter ? { id: projectFilter } : {}),
      },
      select: {
        id: true,
        name: true,
        referenceNo: true,
        status: true,
        estimatedBudgetMinor: true,
        startDate: true,
      },
    });
    const projectIds = projects.map((p) => p.id);

    const [
      periodAccruals,
      periodGroupLabour,
      periodPurchases,
      periodWorkerPayments,
      periodGeneralPayments,
      periodInvoices,
      cumAccruals,
      cumGroupLabour,
      cumPurchases,
      cumWorkerPaymentAllocs,
      cumGeneralPayments,
      cumInvoices,
      workers,
      todayAttendance,
      siteLogsInPeriod,
    ] = await Promise.all([
      prisma.wageAccrual.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId: { in: projectIds },
          status: 'ACTIVE',
          accrualDate: { gte: fromDate, lte: toDate },
        },
        include: { attendanceRecord: { select: { unitsMilli: true } } },
      }),
      prisma.groupLabourExpense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId: { in: projectIds },
          status: 'APPROVED',
          expenseDate: { gte: fromDate, lte: toDate },
        },
      }),
      prisma.expense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId: { in: projectIds },
          status: 'ACTIVE',
          purchaseDate: { gte: fromDate, lte: toDate },
        },
      }),
      prisma.workerPayment.findMany({
        where: {
          organizationId: ctx.organizationId!,
          approvalStatus: 'APPROVED',
          paymentDate: { gte: fromDate, lte: toDate },
          allocations: { some: { projectId: { in: projectIds } } },
        },
        include: { allocations: { where: { projectId: { in: projectIds } } } },
      }),
      prisma.payment.findMany({
        where: {
          organizationId: ctx.organizationId!,
          status: 'CONFIRMED',
          paymentDate: { gte: fromDate, lte: toDate },
          OR: [{ projectId: { in: projectIds } }, { allocations: { some: { projectId: { in: projectIds } } } }],
        },
        include: { allocations: { where: { projectId: { in: projectIds } } } },
      }),
      prisma.invoice.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId: { in: projectIds },
          status: { notIn: ['DRAFT', 'CANCELLED'] },
          issueDate: { gte: fromDate, lte: toDate },
        },
      }),
      // Cumulative up to reporting end date `toDate` for point-in-time metrics & budget utilization
      prisma.wageAccrual.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId: { in: projectIds },
          status: 'ACTIVE',
          accrualDate: { lte: toDate },
        },
        select: { projectId: true, totalWageMinor: true },
      }),
      prisma.groupLabourExpense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId: { in: projectIds },
          status: 'APPROVED',
          expenseDate: { lte: toDate },
        },
        select: { projectId: true, totalAmountMinor: true },
      }),
      prisma.expense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId: { in: projectIds },
          status: 'ACTIVE',
          purchaseDate: { lte: toDate },
        },
        select: { projectId: true, totalAmountMinor: true, paidAmountMinor: true },
      }),
      prisma.workerPaymentAllocation.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId: { in: projectIds },
          workerPayment: { approvalStatus: 'APPROVED', paymentDate: { lte: toDate } },
        },
        select: { allocatedAmountMinor: true },
      }),
      prisma.payment.findMany({
        where: {
          organizationId: ctx.organizationId!,
          status: 'CONFIRMED',
          paymentDate: { lte: toDate },
          OR: [{ projectId: { in: projectIds } }, { allocations: { some: { projectId: { in: projectIds } } } }],
        },
        include: { allocations: { where: { projectId: { in: projectIds } } } },
      }),
      prisma.invoice.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId: { in: projectIds },
          status: { notIn: ['DRAFT', 'CANCELLED'] },
          issueDate: { lte: toDate },
        },
        select: { totalAmountMinor: true, advanceAppliedMinor: true, balanceDueMinor: true },
      }),
      prisma.worker.findMany({
        where: { organizationId: ctx.organizationId! },
        select: { id: true, employmentStatus: true },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId: { in: projectIds },
          attendanceDate: todayDate,
          status: 'APPROVED',
          unitsMilli: { gt: 0 },
        },
        select: { workerId: true },
      }),
      prisma.dailySiteLog.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId: { in: projectIds },
          logDate: { gte: fromDate, lte: toDate },
        },
      }),
    ]);

    // Worker point-in-time balances as of `range.to`
    const workerBalMap = await workersService.computeWorkerBalances(
      ctx.organizationId!,
      workers.map((w) => w.id),
      range.to
    );

    let outstandingWagesMinor = 0n;
    let workerAdvancesMinor = 0n;
    for (const bal of workerBalMap.values()) {
      if (bal.outstandingWagesMinor > 0n) outstandingWagesMinor += bal.outstandingWagesMinor;
      if (bal.outstandingAdvanceMinor > 0n) workerAdvancesMinor += bal.outstandingAdvanceMinor;
    }

    const totalIndivLabourPeriodMinor = sumMinor(periodAccruals.map((a) => a.totalWageMinor));
    const totalGroupLabourPeriodMinor = sumMinor(periodGroupLabour.map((g) => g.totalAmountMinor));
    const totalLabourExpensesMinor = totalIndivLabourPeriodMinor + totalGroupLabourPeriodMinor;
    const totalPurchaseExpensesMinor = sumMinor(periodPurchases.map((e) => e.totalAmountMinor));
    const totalProjectExpensesMinor = totalLabourExpensesMinor + totalPurchaseExpensesMinor;

    const totalWorkerDaysMilli = periodAccruals.reduce(
      (s, a) => s + a.attendanceRecord.unitsMilli,
      0
    );

    const totalWagesPaidMinor = sumMinor(
      periodWorkerPayments
        .filter((p) => p.paymentType === 'WAGE_SETTLEMENT')
        .flatMap((p) => p.allocations.map((a) => a.allocatedAmountMinor))
    );

    const totalInvoicedMinor = sumMinor(periodInvoices.map((i) => i.totalAmountMinor));
    const paymentsReceivedMinor = sumMinor(
      periodGeneralPayments
        .filter((p) => p.direction === 'INFLOW_CUSTOMER_ADVANCE' || p.direction === 'INFLOW_INVOICE')
        .map((p) =>
          p.allocations.length > 0 ? sumMinor(p.allocations.map((a) => a.allocatedAmountMinor)) : p.amountMinor
        )
    );

    // Point-in-time totals as of `range.to`
    const vendorOutstandingPaymentsMinor = sumMinor(
      cumPurchases.map((e) => e.totalAmountMinor - e.paidAmountMinor)
    );
    const outstandingInvoicesMinor = sumMinor(cumInvoices.map((i) => i.balanceDueMinor));

    let cumCustomerAdvReceivedMinor = 0n;
    let cumCustomerInflowMinor = 0n;
    let cumVendorOutflowMinor = 0n;
    for (const p of cumGeneralPayments) {
      const amt =
        p.allocations.length > 0 ? sumMinor(p.allocations.map((a) => a.allocatedAmountMinor)) : p.amountMinor;
      if (p.direction === 'INFLOW_CUSTOMER_ADVANCE') {
        cumCustomerAdvReceivedMinor += amt;
        cumCustomerInflowMinor += amt;
      } else if (p.direction === 'INFLOW_INVOICE' || p.direction === 'REFUND_IN') {
        cumCustomerInflowMinor += amt;
      } else if (p.direction === 'OUTFLOW_VENDOR' || p.direction === 'REFUND_OUT') {
        cumVendorOutflowMinor += amt;
      }
    }
    const cumAdvanceApplied = sumMinor(cumInvoices.map((i) => i.advanceAppliedMinor));
    const customerAdvancesMinor = cumCustomerAdvReceivedMinor - cumAdvanceApplied;
    const cumWorkerOutflow = sumMinor(cumWorkerPaymentAllocs.map((a) => a.allocatedAmountMinor));
    const projectCashBalancesMinor = cumCustomerInflowMinor - (cumWorkerOutflow + cumVendorOutflowMinor);

    // Budget utilization across active/all visible projects
    const cumActualByProject = new Map<string, bigint>();
    for (const a of cumAccruals) {
      cumActualByProject.set(a.projectId, (cumActualByProject.get(a.projectId) ?? 0n) + a.totalWageMinor);
    }
    for (const g of cumGroupLabour) {
      cumActualByProject.set(g.projectId, (cumActualByProject.get(g.projectId) ?? 0n) + g.totalAmountMinor);
    }
    for (const e of cumPurchases) {
      cumActualByProject.set(e.projectId, (cumActualByProject.get(e.projectId) ?? 0n) + e.totalAmountMinor);
    }
    const totalBudgetMinor = sumMinor(projects.map((p) => p.estimatedBudgetMinor));
    const totalCumExpenseMinor = sumMinor(Array.from(cumActualByProject.values()));
    const budgetUtilizationPct =
      totalBudgetMinor > 0n
        ? Number((totalCumExpenseMinor * 10000n) / totalBudgetMinor) / 100
        : 0;

    // Missing daily updates in period (up to today)
    const activeProjects = projects.filter((p) => p.status === 'ACTIVE');
    const checkEnd = range.to <= todayStr ? range.to : todayStr;
    let missingDailyUpdates = 0;
    if (range.from <= checkEnd && activeProjects.length > 0) {
      const checkDates = enumerateDateRange(range.from, checkEnd);
      const logSet = new Set(
        siteLogsInPeriod.map((l) => `${l.projectId}:${l.logDate.toISOString().slice(0, 10)}`)
      );
      for (const proj of activeProjects) {
        const startStr = proj.startDate ? proj.startDate.toISOString().slice(0, 10) : range.from;
        for (const d of checkDates) {
          if (d >= startStr && !logSet.has(`${proj.id}:${d}`)) {
            missingDailyUpdates++;
          }
        }
      }
    }

    // =========================================================================
    // 7 RECHARTS DATASETS
    // =========================================================================
    const dateRange = enumerateDateRange(range.from, range.to);
    const dailyExpensesSeries = dateRange.map((d) => {
      const indiv = sumMinor(
        periodAccruals
          .filter((a) => a.accrualDate.toISOString().slice(0, 10) === d)
          .map((a) => a.totalWageMinor)
      );
      const grp = sumMinor(
        periodGroupLabour
          .filter((g) => g.expenseDate.toISOString().slice(0, 10) === d)
          .map((g) => g.totalAmountMinor)
      );
      const pur = sumMinor(
        periodPurchases
          .filter((e) => e.purchaseDate.toISOString().slice(0, 10) === d)
          .map((e) => e.totalAmountMinor)
      );
      return {
        date: d,
        labourMinor: indiv + grp,
        purchaseMinor: pur,
        totalMinor: indiv + grp + pur,
      };
    });

    const dailyWorkforceSeries = dateRange.map((d) => {
      const dayAcc = periodAccruals.filter(
        (a) => a.accrualDate.toISOString().slice(0, 10) === d && a.attendanceRecord.unitsMilli > 0
      );
      const indivCount = new Set(dayAcc.map((a) => a.workerId)).size;
      const grpCount = periodGroupLabour
        .filter((g) => g.expenseDate.toISOString().slice(0, 10) === d)
        .reduce((s, g) => s + g.headcount, 0);
      return {
        date: d,
        individualWorkers: indivCount,
        groupHeadcount: grpCount,
        totalWorkforce: indivCount + grpCount,
      };
    });

    const labourVsPurchase = [
      { name: 'Individual Labour', valueMinor: totalIndivLabourPeriodMinor },
      { name: 'Group Labour', valueMinor: totalGroupLabourPeriodMinor },
      { name: 'Purchases', valueMinor: totalPurchaseExpensesMinor },
    ];

    const weekMap = new Map<string, { weekStart: string; earnedMinor: bigint; paidMinor: bigint }>();
    for (const d of dateRange) {
      const wb = getWeekBounds(d);
      if (!weekMap.has(wb.start)) {
        weekMap.set(wb.start, { weekStart: wb.start, earnedMinor: 0n, paidMinor: 0n });
      }
    }
    for (const a of periodAccruals) {
      const wb = getWeekBounds(a.accrualDate.toISOString().slice(0, 10));
      const row = weekMap.get(wb.start);
      if (row) row.earnedMinor += a.totalWageMinor;
    }
    for (const wp of periodWorkerPayments) {
      if (wp.paymentType !== 'WAGE_SETTLEMENT') continue;
      const wb = getWeekBounds(wp.paymentDate.toISOString().slice(0, 10));
      const row = weekMap.get(wb.start);
      if (row) {
        row.paidMinor += sumMinor(wp.allocations.map((al) => al.allocatedAmountMinor));
      }
    }
    const weeklyWagesEarnedVsPaid = Array.from(weekMap.values());

    const projectWiseExpenses = projects.map((p) => {
      const l1 = sumMinor(periodAccruals.filter((a) => a.projectId === p.id).map((a) => a.totalWageMinor));
      const l2 = sumMinor(periodGroupLabour.filter((g) => g.projectId === p.id).map((g) => g.totalAmountMinor));
      const pur = sumMinor(periodPurchases.filter((e) => e.projectId === p.id).map((e) => e.totalAmountMinor));
      return {
        projectId: p.id,
        projectName: p.name,
        referenceNo: p.referenceNo,
        labourMinor: l1 + l2,
        purchaseMinor: pur,
        totalMinor: l1 + l2 + pur,
      };
    });

    const monthMap = new Map<string, { month: string; incomeMinor: bigint; outflowMinor: bigint }>();
    for (const p of periodGeneralPayments) {
      const m = p.paymentDate.toISOString().slice(0, 7);
      const row = monthMap.get(m) ?? { month: m, incomeMinor: 0n, outflowMinor: 0n };
      const amt =
        p.allocations.length > 0 ? sumMinor(p.allocations.map((a) => a.allocatedAmountMinor)) : p.amountMinor;
      if (p.direction === 'INFLOW_CUSTOMER_ADVANCE' || p.direction === 'INFLOW_INVOICE' || p.direction === 'REFUND_IN') {
        row.incomeMinor += amt;
      } else {
        row.outflowMinor += amt;
      }
      monthMap.set(m, row);
    }
    for (const wp of periodWorkerPayments) {
      const m = wp.paymentDate.toISOString().slice(0, 7);
      const row = monthMap.get(m) ?? { month: m, incomeMinor: 0n, outflowMinor: 0n };
      row.outflowMinor += sumMinor(wp.allocations.map((a) => a.allocatedAmountMinor));
      monthMap.set(m, row);
    }
    const monthlyIncomeVsOutflow = Array.from(monthMap.values()).sort((a, b) =>
      a.month.localeCompare(b.month)
    );

    const budgetVsActual = projects.map((p) => ({
      projectId: p.id,
      projectName: p.name,
      budgetMinor: p.estimatedBudgetMinor,
      actualMinor: cumActualByProject.get(p.id) ?? 0n,
    }));

    return {
      filter: { preset, from: range.from, to: range.to, timezone: ctx.timezone, today: todayStr },
      periodMetrics: {
        totalProjectExpensesMinor,
        totalLabourExpensesMinor,
        totalPurchaseExpensesMinor,
        totalWorkerDaysMilli,
        totalWagesEarnedMinor: totalIndivLabourPeriodMinor,
        totalWagesPaidMinor,
        totalInvoicedMinor,
        paymentsReceivedMinor,
        missingDailyUpdates,
      },
      pointInTimeMetrics: {
        asOfDate: range.to,
        activeProjects: projects.filter((p) => p.status === 'ACTIVE').length,
        completedProjects: projects.filter((p) => p.status === 'COMPLETED').length,
        registeredWorkers: workers.length,
        activeWorkers: workers.filter((w) => w.employmentStatus === 'ACTIVE').length,
        workersPresentToday: new Set(todayAttendance.map((a) => a.workerId)).size,
        outstandingWagesMinor,
        workerAdvancesMinor,
        vendorOutstandingPaymentsMinor,
        customerAdvancesMinor,
        outstandingInvoicesMinor,
        projectCashBalancesMinor,
        budgetUtilizationPct,
      },
      charts: {
        dailyExpensesSeries,
        dailyWorkforceSeries,
        labourVsPurchase,
        weeklyWagesEarnedVsPaid,
        projectWiseExpenses,
        monthlyIncomeVsOutflow,
        budgetVsActual,
      },
    };
  },

  async getProjectDashboard(ctx: RequestContext, projectId: string, params: { preset?: DateFilterPreset; from?: string; to?: string }) {
    assertProjectAccess(ctx, projectId);
    const todayStr = getOrgDateString(new Date(), ctx.timezone);
    const range = getDateRangeForPreset(params.preset ?? 'MONTHLY', ctx.timezone, {
      referenceDate: todayStr,
      customFrom: params.from,
      customTo: params.to,
    });
    const fromDate = parseDateStrToUtcMidnight(range.from);
    const toDate = parseDateStrToUtcMidnight(range.to);

    const project = await prisma.project.findFirst({
      where: { id: projectId, organizationId: ctx.organizationId! },
    });

    if (ctx.orgRole === 'CLIENT') {
      const [logs, invoices] = await Promise.all([
        prisma.dailySiteLog.findMany({
          where: {
            organizationId: ctx.organizationId!,
            projectId,
            logDate: { gte: fromDate, lte: toDate },
          },
          orderBy: { logDate: 'desc' },
        }),
        prisma.invoice.findMany({
          where: {
            organizationId: ctx.organizationId!,
            projectId,
            status: { notIn: ['DRAFT', 'CANCELLED'] },
          },
          select: {
            id: true,
            invoiceNumber: true,
            issueDate: true,
            dueDate: true,
            status: true,
            totalAmountMinor: true,
            balanceDueMinor: true,
          },
        }),
      ]);
      return {
        isClientView: true,
        project: {
          id: project?.id,
          name: project?.name,
          status: project?.status,
          startDate: project?.startDate,
          expectedCompletionDate: project?.expectedCompletionDate,
        },
        recentLogs: logs,
        invoices,
      };
    }

    const [accruals, grpLabour, purchases, workerAllocs] = await Promise.all([
      prisma.wageAccrual.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          status: 'ACTIVE',
          accrualDate: { gte: fromDate, lte: toDate },
        },
        include: { attendanceRecord: { select: { unitsMilli: true } } },
      }),
      prisma.groupLabourExpense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          status: 'APPROVED',
          expenseDate: { gte: fromDate, lte: toDate },
        },
      }),
      prisma.expense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          status: 'ACTIVE',
          purchaseDate: { gte: fromDate, lte: toDate },
        },
      }),
      prisma.workerPaymentAllocation.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          workerPayment: {
            approvalStatus: 'APPROVED',
            paymentType: 'WAGE_SETTLEMENT',
            paymentDate: { gte: fromDate, lte: toDate },
          },
        },
      }),
    ]);

    const labourMinor =
      sumMinor(accruals.map((a) => a.totalWageMinor)) +
      sumMinor(grpLabour.map((g) => g.totalAmountMinor));
    const purchaseMinor = sumMinor(purchases.map((e) => e.totalAmountMinor));
    const workerDaysMilli = accruals.reduce((s, a) => s + a.attendanceRecord.unitsMilli, 0);
    const wagesPaidMinor = sumMinor(workerAllocs.map((a) => a.allocatedAmountMinor));

    return {
      isClientView: false,
      filter: { from: range.from, to: range.to },
      project,
      metrics: {
        labourMinor,
        purchaseMinor,
        totalExpenseMinor: labourMinor + purchaseMinor,
        workerDaysMilli,
        wagesPaidMinor,
      },
    };
  },
};
