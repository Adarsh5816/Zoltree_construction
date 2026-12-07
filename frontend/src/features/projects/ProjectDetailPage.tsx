import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  MapPin,
  Share2,
  Upload,
} from 'lucide-react';
import { addDaysToDateStr, getOrgDateString } from '@zoltree/shared';
import { api, API_BASE, fmtMoney } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Card, Input, LoadingSpinner, Select } from '../../components/ui/primitives';
import { AttendanceRunner } from '../attendance/AttendanceRunner';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'calendar', label: 'Weekly Calendar' },
  { id: 'attendance', label: 'Labour Attendance' },
  { id: 'workers', label: 'Workers' },
  { id: 'purchases', label: 'Purchases' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'invoices', label: 'Invoices' },
  { id: 'documents', label: 'Documents' },
  { id: 'progress', label: 'Site Progress' },
  { id: 'location', label: 'Location' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function ProjectDetailPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const { me } = useAuth();
  const qc = useQueryClient();
  const currency = me?.context.currency ?? 'INR';
  const today = getOrgDateString(new Date(), me?.context.timezone ?? 'Asia/Kolkata');

  const [tab, setTab] = useState<TabId>('overview');
  const [calView, setCalView] = useState<'weekly' | 'monthly'>('weekly');
  const [calRefDate, setCalRefDate] = useState(today);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [dayAction, setDayAction] = useState<'NONE' | 'ATTENDANCE' | 'PURCHASE'>('NONE');
  const [dayPurForm, setDayPurForm] = useState({
    itemName: '',
    quantity: '1',
    unit: 'nos',
    lineTotalMajor: '',
    paymentStatus: 'UNPAID',
  });
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);

  const { data: projData, isLoading } = useQuery<{
    project: {
      id: string;
      referenceNo: string;
      name: string;
      projectType: string;
      status: string;
      billingMethod: string;
      estimatedBudgetMinor: string;
      contractAmountMinor: string;
      description?: string;
      ownerName?: string;
      ownerPhone?: string;
      ownerEmail?: string;
      ownerAddress?: string;
      siteLatitude?: string;
      siteLongitude?: string;
      siteGpsAccuracyM?: string;
      siteLocationCapturedAt?: string;
      googleMapsUrl?: string;
      locationCapturedBy?: { fullName: string };
      manager?: { fullName: string; email: string };
    };
  }>({
    queryKey: ['project', projectId],
    queryFn: () => api.get(`/projects/${projectId}`),
    enabled: Boolean(projectId),
  });

  const { data: calData } = useQuery<{
    from: string;
    to: string;
    days: Array<{
      date: string;
      dayStatus: string;
      workersPresent: number;
      groupHeadcount: number;
      labourExpenseMinor: string;
      purchaseExpenseMinor: string;
      totalDailyExpenseMinor: string;
      missingUpdate: boolean;
    }>;
  }>({
    queryKey: ['project', projectId, 'calendar', calView, calRefDate],
    queryFn: () => api.get(`/projects/${projectId}/calendar?view=${calView}&referenceDate=${calRefDate}`),
    enabled: Boolean(projectId) && (tab === 'calendar' || tab === 'overview'),
  });

  const { data: dayData } = useQuery<{
    date: string;
    siteLog?: { dayStatus: string; workDescription?: string; notes?: string };
    attendance: Array<{
      id: string;
      attendanceType: string;
      unitsMilli: number;
      worker: { fullName: string; workerCode: string; category: { name: string } };
      wageAccrual?: { totalWageMinor: string };
    }>;
    purchases: Array<{ id: string; expenseRefNo: string; totalAmountMinor: string; paymentStatus: string }>;
    totals: {
      workersPresent: number;
      totalLabourCostMinor: string;
      totalPurchasesMinor: string;
      totalDailyExpenseMinor: string;
    };
  }>({
    queryKey: ['project', projectId, 'daily-log', selectedDay],
    queryFn: () => api.get(`/projects/${projectId}/daily-log/${selectedDay}`),
    enabled: Boolean(projectId && selectedDay),
  });

  const { data: workersData } = useQuery<{
    workers: Array<{
      id: string;
      workerCode: string;
      fullName: string;
      category: { name: string };
      dailyWageMinor: string;
      balances: { outstandingWagesMinor: string };
    }>;
  }>({
    queryKey: ['project', projectId, 'workers'],
    queryFn: () => api.get(`/workers?projectId=${projectId}`),
    enabled: Boolean(projectId) && tab === 'workers',
  });

  const { data: expData } = useQuery<{
    expenses: Array<{
      id: string;
      expenseRefNo: string;
      purchaseDate: string;
      category: string;
      totalAmountMinor: string;
      paidAmountMinor: string;
      paymentStatus: string;
      vendor?: { name: string };
      items: Array<{ itemName: string; quantity: string; unit: string; lineTotalMinor: string }>;
    }>;
  }>({
    queryKey: ['project', projectId, 'expenses'],
    queryFn: () => api.get(`/projects/${projectId}/expenses`),
    enabled: Boolean(projectId) && tab === 'purchases',
  });

  const { data: accData } = useQuery<{
    summary: Record<string, string>;
    transactions: Array<{
      id: string;
      date: string;
      kind: string;
      party: string;
      referenceNo: string;
      method: string;
      direction: 'INFLOW' | 'OUTFLOW';
      amountMinor: string;
    }>;
  }>({
    queryKey: ['project', projectId, 'accounts'],
    queryFn: () => api.get(`/projects/${projectId}/accounts`),
    enabled: Boolean(projectId) && tab === 'accounts',
  });

  const { data: invData } = useQuery<{
    invoices: Array<{
      id: string;
      invoiceNumber: string;
      status: string;
      totalAmountMinor: string;
      balanceDueMinor: string;
      billingPeriodStart: string;
      billingPeriodEnd: string;
    }>;
  }>({
    queryKey: ['project', projectId, 'invoices'],
    queryFn: () => api.get(`/invoices?projectId=${projectId}`),
    enabled: Boolean(projectId) && tab === 'invoices',
  });

  const { data: docsData } = useQuery<{
    attachments: Array<{ id: string; fileName: string; entityType: string; createdAt: string; sizeBytes: number }>;
  }>({
    queryKey: ['project', projectId, 'attachments'],
    queryFn: () => api.get(`/attachments?projectId=${projectId}`),
    enabled: Boolean(projectId) && (tab === 'documents' || tab === 'progress'),
  });

  const gpsMut = useMutation({
    mutationFn: (coords: { latitude: number; longitude: number; accuracyMeters?: number }) =>
      api.put(`/projects/${projectId}/location`, coords),
    onSuccess: () => {
      setGpsStatus('GPS location saved successfully.');
      qc.invalidateQueries({ queryKey: ['project', projectId] });
    },
    onError: (e: Error) => setGpsStatus(e.message),
  });

  const captureBrowserGps = () => {
    if (!navigator.geolocation) {
      setGpsStatus('Geolocation is not supported in this browser.');
      return;
    }
    setGpsStatus('Requesting GPS permission...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        gpsMut.mutate({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: pos.coords.accuracy,
        });
      },
      (err) => setGpsStatus(`GPS Error: ${err.message}`),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  // Purchase quick/itemized state
  const [purForm, setPurForm] = useState({
    purchaseDate: today,
    itemName: '',
    quantity: '1',
    unit: 'nos',
    lineTotalMajor: '',
    paymentStatus: 'UNPAID',
  });
  const purMut = useMutation({
    mutationFn: () =>
      api.post(`/projects/${projectId}/expenses`, {
        purchaseDate: purForm.purchaseDate,
        paymentStatus: purForm.paymentStatus,
        items: [
          {
            itemName: purForm.itemName,
            quantity: purForm.quantity,
            unit: purForm.unit,
            lineTotalMajor: purForm.lineTotalMajor,
          },
        ],
      }),
    onSuccess: () => {
      setPurForm({ ...purForm, itemName: '', lineTotalMajor: '' });
      qc.invalidateQueries({ queryKey: ['project', projectId, 'expenses'] });
    },
  });

  // Customer Advance state
  const [advAmount, setAdvAmount] = useState('');
  const advMut = useMutation({
    mutationFn: () =>
      api.post(`/projects/${projectId}/customer-advances`, {
        paymentDate: today,
        amountMajor: advAmount,
        paymentMethod: 'BANK_TRANSFER',
      }),
    onSuccess: () => {
      setAdvAmount('');
      qc.invalidateQueries({ queryKey: ['project', projectId, 'accounts'] });
    },
  });

  // Quick Invoice Generation from Eligible Expenses
  const [invPeriod, setInvPeriod] = useState({ from: today.slice(0, 8) + '01', to: today });
  const invMut = useMutation({
    mutationFn: async () => {
      const eligible = await api.get<{
        wageAccruals: Array<{ id: string }>;
        groupLabour: Array<{ id: string }>;
        expenses: Array<{ id: string }>;
      }>(`/invoices/projects/${projectId}/eligible-sources?from=${invPeriod.from}&to=${invPeriod.to}`);

      return api.post(`/invoices/projects/${projectId}`, {
        billingPeriodStart: invPeriod.from,
        billingPeriodEnd: invPeriod.to,
        wageAccrualIds: eligible.wageAccruals.map((a) => a.id),
        groupLabourIds: eligible.groupLabour.map((g) => g.id),
        expenseIds: eligible.expenses.map((e) => e.id),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['project', projectId, 'invoices'] });
    },
  });

  const dayPurMut = useMutation({
    mutationFn: () =>
      api.post(`/projects/${projectId}/expenses`, {
        purchaseDate: selectedDay,
        paymentStatus: dayPurForm.paymentStatus,
        items: [
          {
            itemName: dayPurForm.itemName,
            quantity: dayPurForm.quantity,
            unit: dayPurForm.unit,
            lineTotalMajor: dayPurForm.lineTotalMajor,
          },
        ],
      }),
    onSuccess: () => {
      setDayPurForm({ itemName: '', quantity: '1', unit: 'nos', lineTotalMajor: '', paymentStatus: 'UNPAID' });
      setDayAction('NONE');
      qc.invalidateQueries({ queryKey: ['project', projectId, 'calendar'] });
      qc.invalidateQueries({ queryKey: ['project', projectId, 'daily-log', selectedDay] });
      qc.invalidateQueries({ queryKey: ['project', projectId, 'expenses'] });
    },
  });

  const dayLogMut = useMutation({
    mutationFn: (payload: { date: string; dayStatus: 'WORK_DAY' | 'HOLIDAY' | 'NO_WORK'; workDescription?: string }) =>
      api.put(`/projects/${projectId}/daily-log/${payload.date}`, {
        dayStatus: payload.dayStatus,
        workDescription: payload.workDescription,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['project', projectId, 'calendar'] });
      qc.invalidateQueries({ queryKey: ['project', projectId, 'daily-log', selectedDay] });
    },
  });

  const uploadDoc = async (e: React.ChangeEvent<HTMLInputElement>, entityType: 'PROJECT_DOCUMENT' | 'SITE_PHOTO') => {
    const file = e.target.files?.[0];
    if (!file || !projectId) return;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('entityType', entityType);
    fd.append('entityId', entityType === 'SITE_PHOTO' ? today : projectId);
    fd.append('projectId', projectId);
    await api.post('/attachments/upload', fd);
    qc.invalidateQueries({ queryKey: ['project', projectId, 'attachments'] });
  };

  if (isLoading || !projData) return <LoadingSpinner label="Loading project..." />;
  const p = projData.project;
  const visibleTabs = me?.context.orgRole === 'CLIENT' ? TABS.filter((t) => ['overview', 'invoices', 'documents', 'progress', 'location'].includes(t.id)) : TABS;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono font-bold text-teal-700">{p.referenceNo}</span>
            <Badge tone="success">{p.status}</Badge>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">{p.name}</h1>
        </div>
        <div className="text-xs text-slate-500">
          Budget: <strong className="text-slate-900">{fmtMoney(p.estimatedBudgetMinor, currency)}</strong> • Contract:{' '}
          <strong className="text-slate-900">{fmtMoney(p.contractAmountMinor, currency)}</strong>
        </div>
      </div>

      {/* 10-Tab Scrollable Bar */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 border-b border-slate-200">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`whitespace-nowrap px-3.5 py-2.5 text-xs font-semibold rounded-t-xl transition ${
              tab === t.id
                ? 'bg-zoltree-navy text-white'
                : 'text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card className="p-5 space-y-2 text-sm">
            <h3 className="font-bold text-slate-900 text-base">Project Summary</h3>
            <p><span className="text-slate-500">Type:</span> {p.projectType}</p>
            <p><span className="text-slate-500">Billing Method:</span> {p.billingMethod}</p>
            <p><span className="text-slate-500">Manager:</span> {p.manager?.fullName ?? 'Unassigned'}</p>
            {p.description && <p className="text-slate-600 pt-2">{p.description}</p>}
          </Card>
          <Card className="p-5 space-y-2 text-sm">
            <h3 className="font-bold text-slate-900 text-base">Owner / Client Details</h3>
            <p><span className="text-slate-500">Name:</span> {p.ownerName ?? '-'}</p>
            <p><span className="text-slate-500">Phone:</span> {p.ownerPhone ?? '-'}</p>
            <p><span className="text-slate-500">Email:</span> {p.ownerEmail ?? '-'}</p>
            <p><span className="text-slate-500">Address:</span> {p.ownerAddress ?? '-'}</p>
          </Card>
        </div>
      )}

      {tab === 'calendar' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCalRefDate(addDaysToDateStr(calRefDate, calView === 'weekly' ? -7 : -30))}
              >
                <ChevronLeft className="h-4 w-4" /> Prev
              </Button>
              <span className="text-sm font-semibold text-slate-800">
                {calData?.from} – {calData?.to}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCalRefDate(addDaysToDateStr(calRefDate, calView === 'weekly' ? 7 : 30))}
              >
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={calView === 'weekly' ? 'navy' : 'outline'}
                onClick={() => setCalView('weekly')}
              >
                Weekly
              </Button>
              <Button
                size="sm"
                variant={calView === 'monthly' ? 'navy' : 'outline'}
                onClick={() => setCalView('monthly')}
              >
                Monthly
              </Button>
            </div>
          </Card>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
            {calData?.days.map((d) => (
              <Card
                key={d.date}
                className={`p-3 cursor-pointer hover:border-teal-500 transition ${
                  selectedDay === d.date ? 'ring-2 ring-teal-500' : ''
                }`}
              >
                <div
                  onClick={() => {
                    setSelectedDay(d.date);
                    setDayAction('NONE');
                  }}
                  className="space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">{d.date}</span>
                    {d.dayStatus !== 'WORK_DAY' ? (
                      <Badge tone="neutral">{d.dayStatus}</Badge>
                    ) : d.missingUpdate ? (
                      <Badge tone="danger">Missing</Badge>
                    ) : d.date > today && d.workersPresent === 0 && d.purchaseExpenseMinor === '0' ? (
                      <Badge tone="neutral">Upcoming</Badge>
                    ) : (
                      <Badge tone="success">Updated</Badge>
                    )}
                  </div>
                  <div className="text-xs text-slate-600 space-y-0.5 tabular-nums">
                    <div>Workers: <strong>{d.workersPresent + d.groupHeadcount}</strong></div>
                    <div>Labour: {fmtMoney(d.labourExpenseMinor, currency)}</div>
                    <div>Purchase: {fmtMoney(d.purchaseExpenseMinor, currency)}</div>
                    <div className="font-bold text-slate-900 pt-1 border-t border-slate-100">
                      Total: {fmtMoney(d.totalDailyExpenseMinor, currency)}
                    </div>
                  </div>
                </div>
              </Card>
            ))}
          </div>

          {selectedDay && dayData && (
            <Card className="p-5 border-2 border-zoltree-navy space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  Daily Site Record — {selectedDay}
                </h3>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => dayLogMut.mutate({ date: selectedDay, dayStatus: 'HOLIDAY' })}
                  >
                    Mark Holiday
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => dayLogMut.mutate({ date: selectedDay, dayStatus: 'NO_WORK' })}
                  >
                    Mark No Work
                  </Button>
                  <Button
                    size="sm"
                    variant={dayAction === 'PURCHASE' ? 'navy' : 'outline'}
                    onClick={() => setDayAction(dayAction === 'PURCHASE' ? 'NONE' : 'PURCHASE')}
                  >
                    + Add Purchase
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setDayAction(dayAction === 'ATTENDANCE' ? 'NONE' : 'ATTENDANCE')}
                  >
                    {dayAction === 'ATTENDANCE' ? 'Hide Multi-Select Workers' : '+ Add Attendance (Multi-Select)'}
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                <div>Workers Present: <strong>{dayData.totals.workersPresent}</strong></div>
                <div>Labour: <strong>{fmtMoney(dayData.totals.totalLabourCostMinor, currency)}</strong></div>
                <div>Purchases: <strong>{fmtMoney(dayData.totals.totalPurchasesMinor, currency)}</strong></div>
                <div>Total: <strong>{fmtMoney(dayData.totals.totalDailyExpenseMinor, currency)}</strong></div>
              </div>

              {dayAction === 'PURCHASE' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    dayPurMut.mutate();
                  }}
                  className="p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
                >
                  <Input
                    label="Item Name"
                    required
                    placeholder="Cement / Sand / Diesel"
                    value={dayPurForm.itemName}
                    onChange={(e) => setDayPurForm({ ...dayPurForm, itemName: e.target.value })}
                  />
                  <Input
                    label="Qty"
                    type="number"
                    step="0.01"
                    value={dayPurForm.quantity}
                    onChange={(e) => setDayPurForm({ ...dayPurForm, quantity: e.target.value })}
                  />
                  <Input
                    label="Unit"
                    value={dayPurForm.unit}
                    onChange={(e) => setDayPurForm({ ...dayPurForm, unit: e.target.value })}
                  />
                  <Input
                    label="Amount"
                    type="number"
                    step="0.01"
                    required
                    value={dayPurForm.lineTotalMajor}
                    onChange={(e) => setDayPurForm({ ...dayPurForm, lineTotalMajor: e.target.value })}
                  />
                  <Select
                    label="Status"
                    value={dayPurForm.paymentStatus}
                    onChange={(e) => setDayPurForm({ ...dayPurForm, paymentStatus: e.target.value })}
                  >
                    <option value="UNPAID">Unpaid</option>
                    <option value="PAID">Paid</option>
                  </Select>
                  <Button type="submit" disabled={dayPurMut.isPending}>
                    {dayPurMut.isPending ? 'Saving...' : 'Save Purchase'}
                  </Button>
                </form>
              )}

              {dayAction === 'ATTENDANCE' && (
                <div className="pt-3 border-t border-slate-200">
                  <h4 className="text-sm font-bold text-slate-800 mb-3">
                    Select Created Workers for {selectedDay} (Multi-Select)
                  </h4>
                  <AttendanceRunner projectId={projectId!} initialDate={selectedDay} />
                </div>
              )}

              {dayData.attendance.length > 0 && (
                <div className="text-xs space-y-1">
                  <div className="font-semibold text-slate-600 uppercase">Workers Present</div>
                  {dayData.attendance.map((a) => (
                    <div key={a.id} className="flex justify-between py-1 border-b border-slate-100">
                      <span>{a.worker.fullName} ({a.worker.category.name}) — {a.attendanceType}</span>
                      <span className="font-mono font-semibold">{fmtMoney(a.wageAccrual?.totalWageMinor, currency)}</span>
                    </div>
                  ))}
                </div>
              )}

              {dayData.purchases.length > 0 && (
                <div className="text-xs space-y-1 pt-2">
                  <div className="font-semibold text-slate-600 uppercase">Purchases on {selectedDay}</div>
                  {dayData.purchases.map((pur) => (
                    <div key={pur.id} className="flex justify-between py-1 border-b border-slate-100">
                      <span>{pur.expenseRefNo} — {pur.paymentStatus}</span>
                      <span className="font-mono font-semibold">{fmtMoney(pur.totalAmountMinor, currency)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {tab === 'attendance' && <AttendanceRunner projectId={projectId!} initialDate={selectedDay ?? undefined} />}

      {tab === 'workers' && (
        <Card className="p-5">
          <h3 className="font-bold text-slate-900 mb-3">Assigned Workers</h3>
          <div className="space-y-2">
            {workersData?.workers.map((w) => (
              <div key={w.id} className="flex items-center justify-between py-2 border-b border-slate-100 text-sm">
                <div>
                  <strong>{w.fullName}</strong> ({w.workerCode}) • {w.category.name}
                </div>
                <div className="tabular-nums">
                  {fmtMoney(w.dailyWageMinor, currency)}/day | Due: <strong>{fmtMoney(w.balances.outstandingWagesMinor, currency)}</strong>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {tab === 'purchases' && (
        <div className="space-y-4">
          <Card className="p-5">
            <h3 className="font-bold text-slate-900 mb-3">Quick / Itemized Purchase Entry</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                purMut.mutate();
              }}
              className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end"
            >
              <Input
                label="Date"
                type="date"
                value={purForm.purchaseDate}
                onChange={(e) => setPurForm({ ...purForm, purchaseDate: e.target.value })}
              />
              <Input
                label="Item Name"
                required
                placeholder="Cement / Sand"
                value={purForm.itemName}
                onChange={(e) => setPurForm({ ...purForm, itemName: e.target.value })}
              />
              <Input
                label="Qty"
                type="number"
                step="0.01"
                value={purForm.quantity}
                onChange={(e) => setPurForm({ ...purForm, quantity: e.target.value })}
              />
              <Input
                label="Amount"
                type="number"
                step="0.01"
                required
                value={purForm.lineTotalMajor}
                onChange={(e) => setPurForm({ ...purForm, lineTotalMajor: e.target.value })}
              />
              <Select
                label="Status"
                value={purForm.paymentStatus}
                onChange={(e) => setPurForm({ ...purForm, paymentStatus: e.target.value })}
              >
                <option value="UNPAID">Unpaid</option>
                <option value="PAID">Paid</option>
              </Select>
              <Button type="submit" disabled={purMut.isPending}>
                Save Purchase
              </Button>
            </form>
          </Card>

          <Card className="p-5">
            <h3 className="font-bold text-slate-900 mb-3">Project Purchases</h3>
            <div className="space-y-2 text-sm">
              {expData?.expenses.map((ex) => (
                <div key={ex.id} className="flex flex-wrap justify-between py-2 border-b border-slate-100">
                  <div>
                    <span className="font-mono text-xs text-teal-700">{ex.expenseRefNo}</span> •{' '}
                    {ex.items.map((i) => i.itemName).join(', ')} ({ex.purchaseDate.slice(0, 10)})
                  </div>
                  <div className="flex items-center gap-3 tabular-nums">
                    <Badge tone={ex.paymentStatus === 'PAID' ? 'success' : 'warning'}>{ex.paymentStatus}</Badge>
                    <strong>{fmtMoney(ex.totalAmountMinor, currency)}</strong>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === 'accounts' && accData && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            <Card className="p-4"><div className="text-xs text-slate-500">Incurred Expenses</div><div className="text-lg font-bold">{fmtMoney(accData.summary.totalIncurredExpenseMinor, currency)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500">Actual Cash Outflow</div><div className="text-lg font-bold">{fmtMoney(accData.summary.totalCashOutflowMinor, currency)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500">Customer Cash Inflow</div><div className="text-lg font-bold text-emerald-700">{fmtMoney(accData.summary.totalCashInflowMinor, currency)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500">Project Cash Balance</div><div className="text-lg font-bold">{fmtMoney(accData.summary.projectCashBalanceMinor, currency)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500">Labour Payable</div><div className="text-lg font-bold text-amber-700">{fmtMoney(accData.summary.labourPayableBalanceMinor, currency)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500">Vendor Payable</div><div className="text-lg font-bold text-amber-700">{fmtMoney(accData.summary.vendorPayableMinor, currency)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500">Customer Advances</div><div className="text-lg font-bold">{fmtMoney(accData.summary.customerAdvancesReceivedMinor, currency)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500">Outstanding Invoices</div><div className="text-lg font-bold">{fmtMoney(accData.summary.outstandingInvoicesMinor, currency)}</div></Card>
          </div>

          <Card className="p-4 flex flex-wrap gap-3 items-end">
            <Input
              label="Record Customer Advance"
              type="number"
              step="0.01"
              placeholder="Amount"
              value={advAmount}
              onChange={(e) => setAdvAmount(e.target.value)}
            />
            <Button onClick={() => advMut.mutate()} disabled={!advAmount || advMut.isPending}>
              Record Advance
            </Button>
          </Card>

          <Card className="p-5">
            <h3 className="font-bold text-slate-900 mb-3">Cash Transaction History</h3>
            <div className="space-y-2 text-sm">
              {accData.transactions.map((t) => (
                <div key={t.id} className="flex justify-between py-2 border-b border-slate-100">
                  <div>
                    <span className="font-mono text-xs">{t.referenceNo}</span> • {t.party} ({t.kind})
                  </div>
                  <div className={`font-bold tabular-nums ${t.direction === 'INFLOW' ? 'text-emerald-700' : 'text-slate-900'}`}>
                    {t.direction === 'INFLOW' ? '+' : '-'}{fmtMoney(t.amountMinor, currency)}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === 'invoices' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap gap-3 items-end">
            <Input label="Billing From" type="date" value={invPeriod.from} onChange={(e) => setInvPeriod({ ...invPeriod, from: e.target.value })} />
            <Input label="Billing To" type="date" value={invPeriod.to} onChange={(e) => setInvPeriod({ ...invPeriod, to: e.target.value })} />
            <Button onClick={() => invMut.mutate()} disabled={invMut.isPending}>
              {invMut.isPending ? 'Generating Draft...' : 'Generate Draft from Unbilled Expenses'}
            </Button>
          </Card>

          <Card className="p-5">
            <h3 className="font-bold text-slate-900 mb-3">Project Invoices</h3>
            <div className="space-y-2 text-sm">
              {invData?.invoices.map((i) => (
                <div key={i.id} className="flex flex-wrap items-center justify-between py-2.5 border-b border-slate-100 gap-2">
                  <div>
                    <strong>{i.invoiceNumber}</strong> • {i.billingPeriodStart.slice(0, 10)} to {i.billingPeriodEnd.slice(0, 10)}
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge tone={i.status === 'PAID' ? 'success' : 'info'}>{i.status}</Badge>
                    <span className="font-mono font-bold">{fmtMoney(i.totalAmountMinor, currency)}</span>
                    {i.status === 'DRAFT' && (
                      <Button
                        size="sm"
                        onClick={async () => {
                          await api.post(`/invoices/${i.id}/issue`);
                          qc.invalidateQueries({ queryKey: ['project', projectId, 'invoices'] });
                        }}
                      >
                        Issue
                      </Button>
                    )}
                    <a
                      href={`${API_BASE}/invoices/${i.id}/pdf`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-semibold text-teal-700 hover:underline"
                    >
                      PDF
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {(tab === 'documents' || tab === 'progress') && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900">
              {tab === 'documents' ? 'Project Documents' : 'Site Progress Photos'}
            </h3>
            <label className="cursor-pointer inline-flex items-center gap-2 rounded-xl zoltree-gradient text-white px-4 py-2 text-xs font-semibold">
              <Upload className="h-4 w-4" /> Upload File
              <input
                type="file"
                className="hidden"
                onChange={(e) => uploadDoc(e, tab === 'documents' ? 'PROJECT_DOCUMENT' : 'SITE_PHOTO')}
              />
            </label>
          </div>
          <div className="space-y-2 text-sm">
            {docsData?.attachments.map((a) => (
              <div key={a.id} className="flex items-center justify-between py-2 border-b border-slate-100">
                <span>{a.fileName} ({a.entityType})</span>
                <a
                  href={`${API_BASE}/attachments/${a.id}/download`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  Download
                </a>
              </div>
            ))}
          </div>
        </Card>
      )}

      {tab === 'location' && (
        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Site GPS Location</h3>
              <p className="text-xs text-slate-500">
                Capture site coordinates using browser geolocation and share with engineers or clients
              </p>
            </div>
            <Button onClick={captureBrowserGps} disabled={gpsMut.isPending}>
              <MapPin className="h-4 w-4" /> Capture Browser GPS Location
            </Button>
          </div>

          {gpsStatus && <div className="text-sm font-medium text-teal-700">{gpsStatus}</div>}

          {p.googleMapsUrl ? (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>Latitude: <strong className="font-mono">{p.siteLatitude}</strong></div>
                <div>Longitude: <strong className="font-mono">{p.siteLongitude}</strong></div>
                <div>Accuracy: <strong>{p.siteGpsAccuracyM ?? '-'} m</strong></div>
              </div>
              <div className="text-xs text-slate-500">
                Captured by {p.locationCapturedBy?.fullName ?? 'User'} at{' '}
                {p.siteLocationCapturedAt ? new Date(p.siteLocationCapturedAt).toLocaleString() : '-'}
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                <a
                  href={p.googleMapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-zoltree-navy text-white px-4 py-2 text-xs font-semibold"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Open Google Maps
                </a>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(`Site Location for ${p.name}: ${p.googleMapsUrl}`)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 text-white px-4 py-2 text-xs font-semibold"
                >
                  <Share2 className="h-3.5 w-3.5" /> Share WhatsApp
                </a>
                <a
                  href={`https://t.me/share/url?url=${encodeURIComponent(p.googleMapsUrl)}&text=${encodeURIComponent(`Site Location for ${p.name}`)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 text-white px-4 py-2 text-xs font-semibold"
                >
                  <Share2 className="h-3.5 w-3.5" /> Share Telegram
                </a>
              </div>
            </div>
          ) : (
            <div className="text-sm text-slate-500">No GPS coordinates captured yet for this site.</div>
          )}
        </Card>
      )}
    </div>
  );
}
