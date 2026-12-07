import ExcelJS from 'exceljs';
import {
  formatMinorToMajor,
  getDateRangeForPreset,
  getOrgDateString,
  minorToPlainDecimal,
  parseDateStrToUtcMidnight,
  ReportType,
  sumMinor,
} from '@zoltree/shared';
import { prisma } from '../../infrastructure/prisma.js';
import { renderHtmlToPdf } from '../../infrastructure/pdf.js';
import { AppError } from '../../infrastructure/errors.js';
import { assertProjectAccess, getProjectFilterForCtx, RequestContext } from '../../middleware/auth.js';
import { workersService } from '../workers/workers.service.js';
import { accountsService } from '../accounts/accounts.service.js';
import { dashboardsService } from '../dashboards/dashboards.service.js';

export interface ReportFilters {
  projectId?: string;
  workerId?: string;
  categoryId?: string;
  vendorId?: string;
  paymentMethod?: string;
  from?: string;
  to?: string;
}

interface ReportTable {
  title: string;
  subtitle: string;
  columns: Array<{ header: string; key: string; align?: 'left' | 'right' }>;
  rows: Array<Record<string, string | number>>;
  totalsRow?: Record<string, string | number>;
}

export const reportsService = {
  async buildReportTable(
    ctx: RequestContext,
    reportType: ReportType,
    filters: ReportFilters
  ): Promise<ReportTable> {
    if (filters.projectId) assertProjectAccess(ctx, filters.projectId);
    const org = await prisma.organization.findUnique({ where: { id: ctx.organizationId! } });
    if (!org) throw new AppError(404, 'ORG_NOT_FOUND', 'Organization not found');

    const todayStr = getOrgDateString(new Date(), org.timezone);
    const defaultRange =
      reportType === 'daily-attendance' || reportType === 'daily-project-expense'
        ? { from: filters.from ?? todayStr, to: filters.to ?? filters.from ?? todayStr }
        : reportType === 'weekly-attendance' || reportType === 'weekly-wage-settlement'
          ? getDateRangeForPreset('WEEKLY', org.timezone, { referenceDate: filters.from ?? todayStr })
          : getDateRangeForPreset('MONTHLY', org.timezone, {
              referenceDate: filters.from ?? todayStr,
              customFrom: filters.from,
              customTo: filters.to,
            });

    const from = filters.from ?? defaultRange.from;
    const to = filters.to ?? defaultRange.to;
    const fromDate = parseDateStrToUtcMidnight(from);
    const toDate = parseDateStrToUtcMidnight(to);

    const fmt = (v: bigint) => formatMinorToMajor(v, org.currency, org.minorUnitExponent);
    const projectScope = getProjectFilterForCtx(ctx);
    const projectWhere = filters.projectId
      ? filters.projectId
      : projectScope
        ? projectScope
        : undefined;

    switch (reportType) {
      case 'worker-master-register': {
        const workers = await workersService.listWorkers(ctx, {
          categoryId: filters.categoryId,
          projectId: filters.projectId,
        });
        return {
          title: 'Worker Master Register',
          subtitle: `${org.name} • As of ${todayStr}`,
          columns: [
            { header: 'Worker ID', key: 'code' },
            { header: 'Full Name', key: 'name' },
            { header: 'Category', key: 'category' },
            { header: 'Mobile', key: 'mobile' },
            { header: 'Status', key: 'status' },
            { header: 'Daily Wage', key: 'dailyWage', align: 'right' },
            { header: 'Outstanding', key: 'outstanding', align: 'right' },
          ],
          rows: workers.map((w) => ({
            code: w.workerCode,
            name: w.fullName,
            category: w.category.name,
            mobile: w.mobileNumber ?? '-',
            status: w.employmentStatus,
            dailyWage: fmt(w.dailyWageMinor),
            outstanding: fmt(w.balances.outstandingWagesMinor),
          })),
        };
      }

      case 'daily-attendance':
      case 'weekly-attendance':
      case 'monthly-attendance': {
        const records = await prisma.attendanceRecord.findMany({
          where: {
            organizationId: org.id,
            ...(projectWhere ? { projectId: projectWhere } : {}),
            ...(filters.workerId ? { workerId: filters.workerId } : {}),
            ...(filters.categoryId ? { worker: { categoryId: filters.categoryId } } : {}),
            attendanceDate: { gte: fromDate, lte: toDate },
            status: 'APPROVED',
          },
          include: {
            project: true,
            worker: { include: { category: true } },
            wageAccrual: true,
          },
          orderBy: [{ attendanceDate: 'asc' }, { project: { name: 'asc' } }],
        });
        const totalUnits = records.reduce((s, r) => s + r.unitsMilli, 0);
        const totalWage = sumMinor(records.map((r) => r.wageAccrual?.totalWageMinor ?? 0n));
        return {
          title:
            reportType === 'daily-attendance'
              ? 'Daily Attendance Report'
              : reportType === 'weekly-attendance'
                ? 'Weekly Attendance Report'
                : 'Monthly Attendance Report',
          subtitle: `${org.name} • ${from} to ${to}`,
          columns: [
            { header: 'Date', key: 'date' },
            { header: 'Project', key: 'project' },
            { header: 'Worker', key: 'worker' },
            { header: 'Category', key: 'category' },
            { header: 'Type', key: 'type' },
            { header: 'Units', key: 'units', align: 'right' },
            { header: 'OT (hrs)', key: 'ot', align: 'right' },
            { header: 'Wage Earned', key: 'wage', align: 'right' },
          ],
          rows: records.map((r) => ({
            date: r.attendanceDate.toISOString().slice(0, 10),
            project: `${r.project.name} (${r.project.referenceNo})`,
            worker: `${r.worker.fullName} (${r.worker.workerCode})`,
            category: r.worker.category.name,
            type: r.attendanceType,
            units: (r.unitsMilli / 1000).toFixed(2),
            ot: (r.overtimeHoursCenti / 100).toFixed(2),
            wage: fmt(r.wageAccrual?.totalWageMinor ?? 0n),
          })),
          totalsRow: {
            date: 'TOTAL',
            project: `${records.length} entries`,
            worker: '',
            category: '',
            type: '',
            units: (totalUnits / 1000).toFixed(2),
            ot: '',
            wage: fmt(totalWage),
          },
        };
      }

      case 'worker-statement': {
        if (!filters.workerId) throw new AppError(400, 'WORKER_ID_REQUIRED', 'workerId filter is required');
        const profile = await workersService.getWorkerProfile(ctx, filters.workerId);
        const rows = [
          ...profile.attendanceHistory.map((a) => ({
            date: a.attendanceDate.toISOString().slice(0, 10),
            kind: 'WAGE_ACCRUAL',
            project: a.project.name,
            detail: `${a.attendanceType} (${(a.unitsMilli / 1000).toFixed(2)} d)`,
            earned: fmt(a.wageAccrual?.totalWageMinor ?? 0n),
            paid: '-',
          })),
          ...profile.paymentHistory.map((p) => ({
            date: p.paymentDate.toISOString().slice(0, 10),
            kind: p.paymentType,
            project: p.allocations.map((al) => al.project.name).join(', '),
            detail: `${p.paymentRefNo} (${p.paymentMethod})`,
            earned: '-',
            paid: fmt(p.amountMinor),
          })),
        ].sort((a, b) => a.date.localeCompare(b.date));

        return {
          title: `Worker Statement — ${profile.worker.fullName} (${profile.worker.workerCode})`,
          subtitle: `${org.name} • Category: ${profile.worker.category.name} • Outstanding: ${fmt(profile.balances.outstandingWagesMinor)} | Advances: ${fmt(profile.balances.outstandingAdvanceMinor)}`,
          columns: [
            { header: 'Date', key: 'date' },
            { header: 'Type', key: 'kind' },
            { header: 'Project', key: 'project' },
            { header: 'Details', key: 'detail' },
            { header: 'Earned (+)', key: 'earned', align: 'right' },
            { header: 'Paid (-)', key: 'paid', align: 'right' },
          ],
          rows,
          totalsRow: {
            date: 'BALANCE',
            kind: '',
            project: '',
            detail: `Worked ${profile.balances.distinctWorkingDates} days`,
            earned: fmt(profile.balances.totalEarnedWagesMinor),
            paid: fmt(profile.balances.totalWagePaymentsMinor),
          },
        };
      }

      case 'project-labour-statement': {
        const accruals = await prisma.wageAccrual.findMany({
          where: {
            organizationId: org.id,
            ...(projectWhere ? { projectId: projectWhere } : {}),
            status: 'ACTIVE',
            accrualDate: { gte: fromDate, lte: toDate },
          },
          include: { worker: { include: { category: true } }, project: true, attendanceRecord: true },
        });
        const grp = await prisma.groupLabourExpense.findMany({
          where: {
            organizationId: org.id,
            ...(projectWhere ? { projectId: projectWhere } : {}),
            status: 'APPROVED',
            expenseDate: { gte: fromDate, lte: toDate },
          },
          include: { category: true, project: true },
        });
        const rows = [
          ...accruals.map((a) => ({
            date: a.accrualDate.toISOString().slice(0, 10),
            project: a.project.name,
            mode: 'Individual (Mode A)',
            workerOrGroup: `${a.worker.fullName} (${a.worker.category.name})`,
            units: (a.attendanceRecord.unitsMilli / 1000).toFixed(2),
            amount: fmt(a.totalWageMinor),
          })),
          ...grp.map((g) => ({
            date: g.expenseDate.toISOString().slice(0, 10),
            project: g.project.name,
            mode: 'Group (Mode B)',
            workerOrGroup: `${g.category.name} x${g.headcount}${g.subcontractor ? ` (${g.subcontractor})` : ''}`,
            units: String(g.headcount),
            amount: fmt(g.totalAmountMinor),
          })),
        ].sort((a, b) => a.date.localeCompare(b.date));

        const total =
          sumMinor(accruals.map((a) => a.totalWageMinor)) + sumMinor(grp.map((g) => g.totalAmountMinor));
        return {
          title: 'Project-Wise Labour Statement',
          subtitle: `${org.name} • ${from} to ${to}`,
          columns: [
            { header: 'Date', key: 'date' },
            { header: 'Project', key: 'project' },
            { header: 'Mode', key: 'mode' },
            { header: 'Worker / Group', key: 'workerOrGroup' },
            { header: 'Units / Headcount', key: 'units', align: 'right' },
            { header: 'Labour Expense', key: 'amount', align: 'right' },
          ],
          rows,
          totalsRow: { date: 'TOTAL', project: '', mode: '', workerOrGroup: '', units: '', amount: fmt(total) },
        };
      }

      case 'worker-payment-history':
      case 'weekly-wage-settlement':
      case 'monthly-wage-settlement': {
        const payments = await prisma.workerPayment.findMany({
          where: {
            organizationId: org.id,
            approvalStatus: 'APPROVED',
            paymentDate: { gte: fromDate, lte: toDate },
            ...(filters.workerId ? { workerId: filters.workerId } : {}),
            ...(filters.paymentMethod ? { paymentMethod: filters.paymentMethod as never } : {}),
            ...(projectWhere ? { allocations: { some: { projectId: projectWhere } } } : {}),
          },
          include: {
            worker: { include: { category: true } },
            allocations: { include: { project: true } },
          },
          orderBy: { paymentDate: 'asc' },
        });
        const total = sumMinor(payments.map((p) => p.amountMinor));
        return {
          title:
            reportType === 'weekly-wage-settlement'
              ? 'Weekly Wage Settlement Report'
              : reportType === 'monthly-wage-settlement'
                ? 'Monthly Wage Settlement Report'
                : 'Worker Wage Payment History',
          subtitle: `${org.name} • ${from} to ${to}`,
          columns: [
            { header: 'Date', key: 'date' },
            { header: 'Ref #', key: 'ref' },
            { header: 'Worker', key: 'worker' },
            { header: 'Type', key: 'type' },
            { header: 'Method', key: 'method' },
            { header: 'Projects', key: 'projects' },
            { header: 'Amount', key: 'amount', align: 'right' },
          ],
          rows: payments.map((p) => ({
            date: p.paymentDate.toISOString().slice(0, 10),
            ref: p.paymentRefNo,
            worker: `${p.worker.fullName} (${p.worker.workerCode})`,
            type: p.paymentType,
            method: p.paymentMethod,
            projects: Array.from(new Set(p.allocations.map((a) => a.project.name))).join(', '),
            amount: fmt(p.amountMinor),
          })),
          totalsRow: { date: 'TOTAL', ref: '', worker: '', type: '', method: '', projects: '', amount: fmt(total) },
        };
      }

      case 'pending-wage-report':
      case 'worker-advance-report': {
        const workers = await workersService.listWorkers(ctx, {
          categoryId: filters.categoryId,
          projectId: filters.projectId,
          balanceFilter: reportType === 'pending-wage-report' ? 'PENDING' : 'ADVANCE',
        });
        const total = sumMinor(
          workers.map((w) =>
            reportType === 'pending-wage-report'
              ? w.balances.outstandingWagesMinor
              : w.balances.outstandingAdvanceMinor
          )
        );
        return {
          title:
            reportType === 'pending-wage-report' ? 'Pending Wage Report' : 'Worker Advance Report',
          subtitle: `${org.name} • As of ${todayStr}`,
          columns: [
            { header: 'Worker ID', key: 'code' },
            { header: 'Name', key: 'name' },
            { header: 'Category', key: 'category' },
            { header: 'Earned Wages', key: 'earned', align: 'right' },
            { header: 'Paid Wages', key: 'paid', align: 'right' },
            {
              header: reportType === 'pending-wage-report' ? 'Pending Payable' : 'Outstanding Advance',
              key: 'balance',
              align: 'right',
            },
          ],
          rows: workers.map((w) => ({
            code: w.workerCode,
            name: w.fullName,
            category: w.category.name,
            earned: fmt(w.balances.totalEarnedWagesMinor),
            paid: fmt(w.balances.totalWagePaymentsMinor),
            balance: fmt(
              reportType === 'pending-wage-report'
                ? w.balances.outstandingWagesMinor
                : w.balances.outstandingAdvanceMinor
            ),
          })),
          totalsRow: { code: 'TOTAL', name: '', category: '', earned: '', paid: '', balance: fmt(total) },
        };
      }

      case 'purchase-register':
      case 'daily-project-expense': {
        const expenses = await prisma.expense.findMany({
          where: {
            organizationId: org.id,
            status: 'ACTIVE',
            ...(projectWhere ? { projectId: projectWhere } : {}),
            ...(filters.vendorId ? { vendorId: filters.vendorId } : {}),
            purchaseDate: { gte: fromDate, lte: toDate },
          },
          include: { project: true, vendor: true, items: true },
          orderBy: { purchaseDate: 'asc' },
        });
        const total = sumMinor(expenses.map((e) => e.totalAmountMinor));
        const paid = sumMinor(expenses.map((e) => e.paidAmountMinor));
        return {
          title:
            reportType === 'daily-project-expense' ? 'Daily Project Expense Report' : 'Purchase Register',
          subtitle: `${org.name} • ${from} to ${to}`,
          columns: [
            { header: 'Date', key: 'date' },
            { header: 'Ref #', key: 'ref' },
            { header: 'Project', key: 'project' },
            { header: 'Vendor', key: 'vendor' },
            { header: 'Items', key: 'items' },
            { header: 'Status', key: 'status' },
            { header: 'Total', key: 'total', align: 'right' },
            { header: 'Paid', key: 'paid', align: 'right' },
          ],
          rows: expenses.map((e) => ({
            date: e.purchaseDate.toISOString().slice(0, 10),
            ref: e.expenseRefNo,
            project: e.project.name,
            vendor: e.vendor?.name ?? 'Cash / Direct',
            items: e.items.map((i) => `${i.itemName} (${i.quantity} ${i.unit})`).join('; '),
            status: e.paymentStatus,
            total: fmt(e.totalAmountMinor),
            paid: fmt(e.paidAmountMinor),
          })),
          totalsRow: {
            date: 'TOTAL',
            ref: '',
            project: '',
            vendor: '',
            items: '',
            status: '',
            total: fmt(total),
            paid: fmt(paid),
          },
        };
      }

      case 'vendor-outstanding': {
        const vendors = await purchasesServiceListVendorsSafe(ctx);
        const totalOut = sumMinor(vendors.map((v) => v.outstandingPayableMinor));
        return {
          title: 'Vendor Outstanding Report',
          subtitle: `${org.name} • As of ${todayStr}`,
          columns: [
            { header: 'Vendor Name', key: 'name' },
            { header: 'Contact', key: 'phone' },
            { header: 'Total Billed', key: 'billed', align: 'right' },
            { header: 'Total Paid', key: 'paid', align: 'right' },
            { header: 'Outstanding Payable', key: 'outstanding', align: 'right' },
          ],
          rows: vendors.map((v) => ({
            name: v.name,
            phone: v.phone ?? '-',
            billed: fmt(v.totalBilledMinor),
            paid: fmt(v.totalPaidMinor),
            outstanding: fmt(v.outstandingPayableMinor),
          })),
          totalsRow: { name: 'TOTAL', phone: '', billed: '', paid: '', outstanding: fmt(totalOut) },
        };
      }

      case 'project-account-statement': {
        if (!filters.projectId) {
          throw new AppError(400, 'PROJECT_ID_REQUIRED', 'projectId is required for project account statement');
        }
        const acc = await accountsService.getProjectAccounts(ctx, filters.projectId, { asOfDate: to });
        return {
          title: `Project Account Statement — ${acc.project.name}`,
          subtitle: `${org.name} • As of ${to} • Cash Balance: ${fmt(acc.summary.projectCashBalanceMinor)}`,
          columns: [
            { header: 'Date', key: 'date' },
            { header: 'Ref #', key: 'ref' },
            { header: 'Type', key: 'kind' },
            { header: 'Party', key: 'party' },
            { header: 'Method', key: 'method' },
            { header: 'Direction', key: 'direction' },
            { header: 'Amount', key: 'amount', align: 'right' },
          ],
          rows: acc.transactions.map((t) => ({
            date: t.date.toISOString().slice(0, 10),
            ref: t.referenceNo,
            kind: t.kind,
            party: t.party,
            method: t.method,
            direction: t.direction,
            amount: fmt(t.amountMinor),
          })),
        };
      }

      case 'customer-invoice-register':
      case 'customer-outstanding': {
        const invoices = await prisma.invoice.findMany({
          where: {
            organizationId: org.id,
            ...(projectWhere ? { projectId: projectWhere } : {}),
            ...(reportType === 'customer-outstanding'
              ? { status: { in: ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'] }, balanceDueMinor: { gt: 0n } }
              : { status: { not: 'CANCELLED' } }),
          },
          include: { project: true, client: true },
          orderBy: { createdAt: 'desc' },
        });
        const totalInv = sumMinor(invoices.map((i) => i.totalAmountMinor));
        const totalDue = sumMinor(invoices.map((i) => i.balanceDueMinor));
        return {
          title:
            reportType === 'customer-outstanding'
              ? 'Customer Outstanding Report'
              : 'Customer Invoice Register',
          subtitle: `${org.name} • As of ${todayStr}`,
          columns: [
            { header: 'Invoice #', key: 'invNo' },
            { header: 'Project', key: 'project' },
            { header: 'Client', key: 'client' },
            { header: 'Issue Date', key: 'issueDate' },
            { header: 'Due Date', key: 'dueDate' },
            { header: 'Status', key: 'status' },
            { header: 'Total', key: 'total', align: 'right' },
            { header: 'Balance Due', key: 'due', align: 'right' },
          ],
          rows: invoices.map((i) => ({
            invNo: i.invoiceNumber,
            project: i.project.name,
            client: i.client?.name ?? i.project.ownerName ?? '-',
            issueDate: i.issueDate ? i.issueDate.toISOString().slice(0, 10) : 'DRAFT',
            dueDate: i.dueDate ? i.dueDate.toISOString().slice(0, 10) : '-',
            status: i.status,
            total: fmt(i.totalAmountMinor),
            due: fmt(i.balanceDueMinor),
          })),
          totalsRow: {
            invNo: 'TOTAL',
            project: '',
            client: '',
            issueDate: '',
            dueDate: '',
            status: '',
            total: fmt(totalInv),
            due: fmt(totalDue),
          },
        };
      }

      case 'budget-vs-actual':
      case 'project-margin': {
        const dash = await dashboardsService.getCompanyDashboard(ctx, {
          preset: 'CUSTOM',
          from,
          to,
        });
        const invoices = await prisma.invoice.findMany({
          where: {
            organizationId: org.id,
            status: { notIn: ['DRAFT', 'CANCELLED'] },
          },
          select: { projectId: true, taxableAmountMinor: true },
        });
        const cashIn = await prisma.payment.findMany({
          where: {
            organizationId: org.id,
            status: 'CONFIRMED',
            direction: { in: ['INFLOW_CUSTOMER_ADVANCE', 'INFLOW_INVOICE'] },
          },
          select: { projectId: true, amountMinor: true },
        });

        return {
          title:
            reportType === 'budget-vs-actual'
              ? 'Budget vs Actual Report'
              : `Project Margin Report (${org.revenueRecognitionMethod})`,
          subtitle: `${org.name} • As of ${to}`,
          columns:
            reportType === 'budget-vs-actual'
              ? [
                  { header: 'Project', key: 'project' },
                  { header: 'Estimated Budget', key: 'budget', align: 'right' },
                  { header: 'Actual Cost', key: 'actual', align: 'right' },
                  { header: 'Variance', key: 'variance', align: 'right' },
                ]
              : [
                  { header: 'Project', key: 'project' },
                  { header: 'Recognized Revenue', key: 'revenue', align: 'right' },
                  { header: 'Actual Cost', key: 'actual', align: 'right' },
                  { header: 'Gross Margin', key: 'margin', align: 'right' },
                ],
          rows: dash.charts.budgetVsActual.map((b): Record<string, string | number> => {
            if (reportType === 'budget-vs-actual') {
              return {
                project: b.projectName,
                budget: fmt(b.budgetMinor),
                actual: fmt(b.actualMinor),
                variance: fmt(b.budgetMinor - b.actualMinor),
              };
            }
            const rev =
              org.revenueRecognitionMethod === 'CASH_RECEIVED'
                ? sumMinor(cashIn.filter((c) => c.projectId === b.projectId).map((c) => c.amountMinor))
                : sumMinor(invoices.filter((i) => i.projectId === b.projectId).map((i) => i.taxableAmountMinor));
            return {
              project: b.projectName,
              revenue: fmt(rev),
              actual: fmt(b.actualMinor),
              margin: fmt(rev - b.actualMinor),
            };
          }),
        };
      }

      case 'company-financial-summary': {
        const dash = await dashboardsService.getCompanyDashboard(ctx, {
          preset: 'CUSTOM',
          from,
          to,
        });
        return {
          title: 'Company Financial Summary',
          subtitle: `${org.name} • Period: ${from} to ${to} (${org.timezone})`,
          columns: [
            { header: 'Metric', key: 'metric' },
            { header: 'Scope', key: 'scope' },
            { header: 'Value', key: 'value', align: 'right' },
          ],
          rows: [
            { metric: 'Total Labour Expenses', scope: 'Period', value: fmt(dash.periodMetrics.totalLabourExpensesMinor) },
            { metric: 'Total Purchase Expenses', scope: 'Period', value: fmt(dash.periodMetrics.totalPurchaseExpensesMinor) },
            { metric: 'Total Project Expenses', scope: 'Period', value: fmt(dash.periodMetrics.totalProjectExpensesMinor) },
            { metric: 'Total Wages Earned', scope: 'Period', value: fmt(dash.periodMetrics.totalWagesEarnedMinor) },
            { metric: 'Total Wages Paid', scope: 'Period', value: fmt(dash.periodMetrics.totalWagesPaidMinor) },
            { metric: 'Total Invoiced', scope: 'Period', value: fmt(dash.periodMetrics.totalInvoicedMinor) },
            { metric: 'Payments Received', scope: 'Period', value: fmt(dash.periodMetrics.paymentsReceivedMinor) },
            { metric: 'Outstanding Worker Wages', scope: `As of ${to}`, value: fmt(dash.pointInTimeMetrics.outstandingWagesMinor) },
            { metric: 'Worker Advances', scope: `As of ${to}`, value: fmt(dash.pointInTimeMetrics.workerAdvancesMinor) },
            { metric: 'Vendor Outstanding', scope: `As of ${to}`, value: fmt(dash.pointInTimeMetrics.vendorOutstandingPaymentsMinor) },
            { metric: 'Customer Advances', scope: `As of ${to}`, value: fmt(dash.pointInTimeMetrics.customerAdvancesMinor) },
            { metric: 'Outstanding Invoices', scope: `As of ${to}`, value: fmt(dash.pointInTimeMetrics.outstandingInvoicesMinor) },
            { metric: 'Project Cash Balances', scope: `As of ${to}`, value: fmt(dash.pointInTimeMetrics.projectCashBalancesMinor) },
            { metric: 'Budget Utilization', scope: `As of ${to}`, value: `${dash.pointInTimeMetrics.budgetUtilizationPct.toFixed(2)}%` },
          ],
        };
      }
    }
  },

  async generateReport(
    ctx: RequestContext,
    reportType: ReportType,
    format: 'pdf' | 'xlsx',
    filters: ReportFilters
  ): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const table = await this.buildReportTable(ctx, reportType, filters);
    const stamp = new Date().toISOString().slice(0, 10);

    if (format === 'xlsx') {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'Zoltree SiteBooks';
      const sheet = workbook.addWorksheet(table.title.slice(0, 31));

      sheet.addRow([table.title]);
      sheet.getRow(1).font = { bold: true, size: 14, color: { argb: 'FF0B1F3A' } };
      sheet.addRow([table.subtitle]);
      sheet.addRow([]);

      sheet.columns = table.columns.map((c) => ({
        header: c.header,
        key: c.key,
        width: Math.max(16, c.header.length + 6),
      }));
      const headerRow = sheet.addRow(table.columns.map((c) => c.header));
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1F3A' } };

      for (const r of table.rows) {
        sheet.addRow(table.columns.map((c) => r[c.key] ?? ''));
      }
      if (table.totalsRow) {
        const tr = sheet.addRow(table.columns.map((c) => table.totalsRow![c.key] ?? ''));
        tr.font = { bold: true };
      }

      const arrayBuf = await workbook.xlsx.writeBuffer();
      return {
        buffer: Buffer.from(arrayBuf),
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName: `zoltree-${reportType}-${stamp}.xlsx`,
      };
    }

    const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
body { font-family: Arial, sans-serif; color: #0f172a; padding: 20px; font-size: 11px; }
.hdr { background: #0B1F3A; color: #fff; padding: 14px 18px; border-radius: 6px; margin-bottom: 12px; }
.hdr h2 { margin: 0 0 4px 0; font-size: 16px; }
.hdr div { font-size: 11px; opacity: 0.85; }
table { width: 100%; border-collapse: collapse; }
th { background: #132D52; color: #fff; padding: 6px 8px; text-align: left; }
td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; }
.right { text-align: right; font-family: monospace; }
tfoot td { font-weight: bold; background: #f1f5f9; border-top: 2px solid #0B1F3A; }
</style></head>
<body>
  <div class="hdr"><h2>${table.title}</h2><div>${table.subtitle} • Zoltree SiteBooks (ABSORB AND UPGRADE)</div></div>
  <table>
    <thead><tr>${table.columns.map((c) => `<th class="${c.align === 'right' ? 'right' : ''}">${c.header}</th>`).join('')}</tr></thead>
    <tbody>${table.rows.map((r) => `<tr>${table.columns.map((c) => `<td class="${c.align === 'right' ? 'right' : ''}">${r[c.key] ?? ''}</td>`).join('')}</tr>`).join('')}</tbody>
    ${table.totalsRow ? `<tfoot><tr>${table.columns.map((c) => `<td class="${c.align === 'right' ? 'right' : ''}">${table.totalsRow![c.key] ?? ''}</td>`).join('')}</tr></tfoot>` : ''}
  </table>
</body></html>`;

    const buffer = await renderHtmlToPdf(html);
    return {
      buffer,
      contentType: 'application/pdf',
      fileName: `zoltree-${reportType}-${stamp}.pdf`,
    };
  },
};

async function purchasesServiceListVendorsSafe(ctx: RequestContext) {
  const vendors = await prisma.vendor.findMany({
    where: { organizationId: ctx.organizationId!, isActive: true },
    include: {
      expenses: { where: { status: 'ACTIVE' }, select: { totalAmountMinor: true, paidAmountMinor: true } },
    },
    orderBy: { name: 'asc' },
  });
  return vendors.map((v) => {
    const totalBilledMinor = sumMinor(v.expenses.map((e) => e.totalAmountMinor));
    const totalPaidMinor = sumMinor(v.expenses.map((e) => e.paidAmountMinor));
    return {
      ...v,
      totalBilledMinor,
      totalPaidMinor,
      outstandingPayableMinor: totalBilledMinor - totalPaidMinor,
    };
  });
}

// Re-export unused helper cleanly if needed
export { minorToPlainDecimal };
