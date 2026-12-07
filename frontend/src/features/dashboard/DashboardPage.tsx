import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DateFilterPreset } from '@zoltree/shared';
import { api, fmtMoney, minorToChartsMajor } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Card, Input, LoadingSpinner } from '../../components/ui/primitives';

interface DashboardResponse {
  filter: { preset: DateFilterPreset; from: string; to: string; timezone: string; today: string };
  periodMetrics: {
    totalProjectExpensesMinor: string;
    totalLabourExpensesMinor: string;
    totalPurchaseExpensesMinor: string;
    totalWorkerDaysMilli: number;
    totalWagesEarnedMinor: string;
    totalWagesPaidMinor: string;
    totalInvoicedMinor: string;
    paymentsReceivedMinor: string;
    missingDailyUpdates: number;
  };
  pointInTimeMetrics: {
    asOfDate: string;
    activeProjects: number;
    completedProjects: number;
    registeredWorkers: number;
    activeWorkers: number;
    workersPresentToday: number;
    outstandingWagesMinor: string;
    workerAdvancesMinor: string;
    vendorOutstandingPaymentsMinor: string;
    customerAdvancesMinor: string;
    outstandingInvoicesMinor: string;
    projectCashBalancesMinor: string;
    budgetUtilizationPct: number;
  };
  charts: {
    dailyExpensesSeries: Array<{ date: string; labourMinor: string; purchaseMinor: string; totalMinor: string }>;
    dailyWorkforceSeries: Array<{ date: string; individualWorkers: number; groupHeadcount: number; totalWorkforce: number }>;
    labourVsPurchase: Array<{ name: string; valueMinor: string }>;
    weeklyWagesEarnedVsPaid: Array<{ weekStart: string; earnedMinor: string; paidMinor: string }>;
    projectWiseExpenses: Array<{ projectName: string; labourMinor: string; purchaseMinor: string }>;
    monthlyIncomeVsOutflow: Array<{ month: string; incomeMinor: string; outflowMinor: string }>;
    budgetVsActual: Array<{ projectName: string; budgetMinor: string; actualMinor: string }>;
  };
}

const PRESETS: DateFilterPreset[] = ['TODAY', 'DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY', 'CUSTOM'];
const PIE_COLORS = ['#0B1F3A', '#10B981', '#0D9488'];

export function DashboardPage() {
  const { me } = useAuth();
  const currency = me?.context.currency ?? 'INR';
  const exp = me?.context.minorUnitExponent ?? 2;

  const [preset, setPreset] = useState<DateFilterPreset>('MONTHLY');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  const queryStr =
    preset === 'CUSTOM' && customFrom
      ? `?preset=CUSTOM&from=${customFrom}&to=${customTo || customFrom}`
      : preset === 'DAILY' && customFrom
        ? `?preset=DAILY&from=${customFrom}`
        : `?preset=${preset}`;

  const { data, isLoading } = useQuery<DashboardResponse>({
    queryKey: ['dashboard', 'company', preset, customFrom, customTo],
    queryFn: () => api.get(`/dashboard/company${queryStr}`),
  });

  if (isLoading || !data) return <LoadingSpinner label="Calculating company financials..." />;

  const { periodMetrics: pm, pointInTimeMetrics: pit, charts } = data;
  const f = (v: string) => fmtMoney(v, currency, exp);

  const periodKpis = [
    { label: 'Total Project Expenses', value: f(pm.totalProjectExpensesMinor) },
    { label: 'Total Labour Expenses', value: f(pm.totalLabourExpensesMinor) },
    { label: 'Total Purchase Expenses', value: f(pm.totalPurchaseExpensesMinor) },
    { label: 'Total Worker-Days', value: (pm.totalWorkerDaysMilli / 1000).toFixed(2) },
    { label: 'Total Wages Earned', value: f(pm.totalWagesEarnedMinor) },
    { label: 'Total Wages Paid', value: f(pm.totalWagesPaidMinor) },
    { label: 'Total Invoiced', value: f(pm.totalInvoicedMinor) },
    { label: 'Payments Received', value: f(pm.paymentsReceivedMinor) },
    { label: 'Missing Daily Updates', value: String(pm.missingDailyUpdates), warn: pm.missingDailyUpdates > 0 },
  ];

  const pointKpis = [
    { label: 'Active Projects', value: String(pit.activeProjects) },
    { label: 'Completed Projects', value: String(pit.completedProjects) },
    { label: 'Registered Workers', value: String(pit.registeredWorkers) },
    { label: 'Active Workers', value: String(pit.activeWorkers) },
    { label: 'Workers Present Today', value: String(pit.workersPresentToday) },
    { label: 'Outstanding Wages', value: f(pit.outstandingWagesMinor), tone: 'amber' },
    { label: 'Worker Advances', value: f(pit.workerAdvancesMinor) },
    { label: 'Vendor Outstanding', value: f(pit.vendorOutstandingPaymentsMinor), tone: 'amber' },
    { label: 'Customer Advances', value: f(pit.customerAdvancesMinor) },
    { label: 'Outstanding Invoices', value: f(pit.outstandingInvoicesMinor) },
    { label: 'Project Cash Balances', value: f(pit.projectCashBalancesMinor) },
    { label: 'Budget Utilization', value: `${pit.budgetUtilizationPct.toFixed(1)}%` },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Company Financial Dashboard</h1>
          <p className="text-sm text-slate-500">
            Period: <span className="font-semibold text-slate-700">{data.filter.from}</span> to{' '}
            <span className="font-semibold text-slate-700">{data.filter.to}</span> ({data.filter.timezone})
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p}
              onClick={() => setPreset(p)}
              className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold transition ${
                preset === p
                  ? 'zoltree-gradient text-white shadow-sm'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {(preset === 'CUSTOM' || preset === 'DAILY') && (
        <Card className="p-4 flex flex-wrap gap-4 items-end">
          <Input
            label={preset === 'DAILY' ? 'Select Day' : 'From Date'}
            type="date"
            value={customFrom}
            onChange={(e) => setCustomFrom(e.target.value)}
          />
          {preset === 'CUSTOM' && (
            <Input
              label="To Date"
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
            />
          )}
        </Card>
      )}

      {/* Period Metrics */}
      <div>
        <div className="flex items-center gap-2 mb-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-600">Period Activity</h2>
          <Badge tone="info">{data.filter.from} – {data.filter.to}</Badge>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {periodKpis.map((k) => (
            <Card key={k.label} className="p-4">
              <div className="text-xs font-medium text-slate-500">{k.label}</div>
              <div className={`mt-1.5 text-lg font-bold tabular-nums ${k.warn ? 'text-red-600' : 'text-slate-900'}`}>
                {k.value}
              </div>
            </Card>
          ))}
        </div>
      </div>

      {/* Point-in-time Balances */}
      <div>
        <div className="flex items-center gap-2 mb-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-600">
            Point-in-Time Balances & Standing
          </h2>
          <Badge tone="neutral">As of {pit.asOfDate}</Badge>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {pointKpis.map((k) => (
            <Card key={k.label} className="p-4">
              <div className="text-xs font-medium text-slate-500">{k.label}</div>
              <div
                className={`mt-1.5 text-lg font-bold tabular-nums ${
                  k.tone === 'amber' ? 'text-amber-700' : 'text-slate-900'
                }`}
              >
                {k.value}
              </div>
            </Card>
          ))}
        </div>
      </div>

      {/* 7 Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5">
          <h3 className="text-sm font-bold text-slate-800 mb-4">1. Daily Expenses (Labour vs Purchase)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={charts.dailyExpensesSeries.map((d) => ({
                  date: d.date.slice(5),
                  Labour: minorToChartsMajor(d.labourMinor),
                  Purchase: minorToChartsMajor(d.purchaseMinor),
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Area type="monotone" dataKey="Labour" stackId="1" stroke="#0B1F3A" fill="#0B1F3A" fillOpacity={0.75} />
                <Area type="monotone" dataKey="Purchase" stackId="1" stroke="#10B981" fill="#10B981" fillOpacity={0.65} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="text-sm font-bold text-slate-800 mb-4">2. Daily Workforce Headcount</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={charts.dailyWorkforceSeries.map((d) => ({ ...d, date: d.date.slice(5) }))}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="individualWorkers" name="Individual Workers" stroke="#0D9488" strokeWidth={2} />
                <Line type="monotone" dataKey="groupHeadcount" name="Group Labour" stroke="#F59E0B" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="text-sm font-bold text-slate-800 mb-4">3. Labour vs Purchase Expenses</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={charts.labourVsPurchase.map((i) => ({ name: i.name, value: minorToChartsMajor(i.valueMinor) }))}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  outerRadius={85}
                  label
                >
                  {charts.labourVsPurchase.map((_, idx) => (
                    <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="text-sm font-bold text-slate-800 mb-4">4. Weekly Wages Earned vs Paid</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={charts.weeklyWagesEarnedVsPaid.map((w) => ({
                  week: w.weekStart.slice(5),
                  Earned: minorToChartsMajor(w.earnedMinor),
                  Paid: minorToChartsMajor(w.paidMinor),
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="week" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="Earned" fill="#0B1F3A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Paid" fill="#10B981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="text-sm font-bold text-slate-800 mb-4">5. Project-Wise Expenses</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={charts.projectWiseExpenses.map((p) => ({
                  project: p.projectName.slice(0, 16),
                  Labour: minorToChartsMajor(p.labourMinor),
                  Purchase: minorToChartsMajor(p.purchaseMinor),
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="project" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="Labour" stackId="a" fill="#0B1F3A" />
                <Bar dataKey="Purchase" stackId="a" fill="#0D9488" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="text-sm font-bold text-slate-800 mb-4">6. Monthly Income vs Cash Outflow</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={charts.monthlyIncomeVsOutflow.map((m) => ({
                  month: m.month,
                  Income: minorToChartsMajor(m.incomeMinor),
                  Outflow: minorToChartsMajor(m.outflowMinor),
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="Income" fill="#10B981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Outflow" fill="#EF4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-5 lg:col-span-2">
          <h3 className="text-sm font-bold text-slate-800 mb-4">7. Budget vs Actual Costs</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={charts.budgetVsActual.map((b) => ({
                  project: b.projectName,
                  Budget: minorToChartsMajor(b.budgetMinor),
                  Actual: minorToChartsMajor(b.actualMinor),
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="project" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="Budget" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Actual" fill="#0B1F3A" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>
    </div>
  );
}
