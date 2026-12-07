import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Eye } from 'lucide-react';
import { REPORT_TYPES, ReportType } from '@zoltree/shared';
import { api, API_BASE } from '../../lib/api';
import { Button, Card, Input, Select } from '../../components/ui/primitives';

const REPORT_LABELS: Record<ReportType, string> = {
  'worker-master-register': 'Worker Master Register',
  'daily-attendance': 'Daily Attendance',
  'weekly-attendance': 'Weekly Attendance',
  'monthly-attendance': 'Monthly Attendance',
  'worker-statement': 'Individual Worker Statement',
  'project-labour-statement': 'Project-Wise Labour Statement',
  'worker-payment-history': 'Worker Wage Payment History',
  'pending-wage-report': 'Pending Wage Report',
  'worker-advance-report': 'Worker Advance Report',
  'weekly-wage-settlement': 'Weekly Wage Settlement Report',
  'monthly-wage-settlement': 'Monthly Wage Settlement Report',
  'purchase-register': 'Purchase Register',
  'vendor-outstanding': 'Vendor Outstanding Report',
  'daily-project-expense': 'Daily Project Expense Report',
  'project-account-statement': 'Project Account Statement',
  'customer-invoice-register': 'Customer Invoice Register',
  'customer-outstanding': 'Customer Outstanding Report',
  'budget-vs-actual': 'Budget vs Actual',
  'company-financial-summary': 'Company Financial Summary',
  'project-margin': 'Project Margin Report',
};

export function ReportsPage() {
  const [reportType, setReportType] = useState<ReportType>('company-financial-summary');
  const [projectId, setProjectId] = useState('');
  const [workerId, setWorkerId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [previewKey, setPreviewKey] = useState(0);

  const { data: projData } = useQuery<{ projects: Array<{ id: string; name: string }> }>({
    queryKey: ['projects'],
    queryFn: () => api.get('/projects'),
  });
  const { data: workersData } = useQuery<{ workers: Array<{ id: string; fullName: string; workerCode: string }> }>({
    queryKey: ['workers'],
    queryFn: () => api.get('/workers'),
  });

  const buildQs = (extra: Record<string, string>) => {
    const qs = new URLSearchParams();
    if (projectId) qs.set('projectId', projectId);
    if (workerId) qs.set('workerId', workerId);
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    for (const [k, v] of Object.entries(extra)) qs.set(k, v);
    return qs.toString();
  };

  const { data: preview, isFetching } = useQuery<{
    title: string;
    subtitle: string;
    columns: Array<{ header: string; key: string; align?: 'left' | 'right' }>;
    rows: Array<Record<string, string | number>>;
    totalsRow?: Record<string, string | number>;
  }>({
    queryKey: ['report-preview', reportType, projectId, workerId, from, to, previewKey],
    queryFn: () => api.get(`/reports/${reportType}?${buildQs({ preview: 'json' })}`),
    enabled: previewKey > 0,
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Financial & Site Reports</h1>
        <p className="text-sm text-slate-500">Export any of the 20 operational and accounting reports in PDF or Excel</p>
      </div>

      <Card className="p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Select label="Report Type" value={reportType} onChange={(e) => setReportType(e.target.value as ReportType)}>
            {REPORT_TYPES.map((rt) => (
              <option key={rt} value={rt}>
                {REPORT_LABELS[rt]}
              </option>
            ))}
          </Select>
          <Select label="Project (Optional)" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">All Authorized Projects</option>
            {projData?.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <Select label="Worker (Optional)" value={workerId} onChange={(e) => setWorkerId(e.target.value)}>
            <option value="">All Workers</option>
            {workersData?.workers.map((w) => (
              <option key={w.id} value={w.id}>
                {w.fullName} ({w.workerCode})
              </option>
            ))}
          </Select>
          <Input label="From Date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input label="To Date" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>

        <div className="flex flex-wrap gap-2 pt-2">
          <Button variant="navy" onClick={() => setPreviewKey((k) => k + 1)} disabled={isFetching}>
            <Eye className="h-4 w-4" /> {isFetching ? 'Generating...' : 'Preview Report'}
          </Button>
          <a
            href={`${API_BASE}/reports/${reportType}?${buildQs({ format: 'pdf' })}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-xl zoltree-gradient text-white px-4 py-2.5 text-sm font-semibold"
          >
            <Download className="h-4 w-4" /> Download PDF
          </a>
          <a
            href={`${API_BASE}/reports/${reportType}?${buildQs({ format: 'xlsx' })}`}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold"
          >
            <Download className="h-4 w-4" /> Download Excel (.xlsx)
          </a>
        </div>
      </Card>

      {preview && (
        <Card className="p-5 overflow-x-auto">
          <h3 className="text-base font-bold text-slate-900">{preview.title}</h3>
          <p className="text-xs text-slate-500 mb-4">{preview.subtitle}</p>
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                {preview.columns.map((c) => (
                  <th
                    key={c.key}
                    className={`p-2.5 text-xs font-semibold text-slate-600 ${
                      c.align === 'right' ? 'text-right' : 'text-left'
                    }`}
                  >
                    {c.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((r, i) => (
                <tr key={i} className="border-b border-slate-100">
                  {preview.columns.map((c) => (
                    <td
                      key={c.key}
                      className={`p-2.5 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}
                    >
                      {r[c.key] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {preview.totalsRow && (
              <tfoot>
                <tr className="bg-slate-100 font-bold">
                  {preview.columns.map((c) => (
                    <td
                      key={c.key}
                      className={`p-2.5 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}
                    >
                      {preview.totalsRow![c.key] ?? ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </Card>
      )}
    </div>
  );
}
