import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { getOrgDateString } from '@zoltree/shared';
import { api, API_BASE, fmtMoney } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Card, Input, LoadingSpinner } from '../../components/ui/primitives';

interface WorkerProfileResponse {
  worker: {
    id: string;
    workerCode: string;
    fullName: string;
    category: { name: string };
    mobileNumber?: string | null;
    dailyWageMinor: string;
    overtimeHourlyRateMinor?: string | null;
    employmentStatus: string;
    assignedProjects: Array<{ id: string; name: string; referenceNo: string }>;
  };
  balances: {
    distinctWorkingDates: number;
    totalUnitsMilli: number;
    totalHoursCenti: number;
    totalEarnedWagesMinor: string;
    totalOvertimeWagesMinor: string;
    totalWagePaymentsMinor: string;
    outstandingWagesMinor: string;
    outstandingAdvanceMinor: string;
  };
  projectBreakdown: Array<{
    projectId: string;
    projectName: string;
    earnedMinor: string;
    settledMinor: string;
    outstandingMinor: string;
  }>;
  attendanceHistory: Array<{
    id: string;
    attendanceDate: string;
    attendanceType: string;
    unitsMilli: number;
    wageRateSnapshotMinor: string;
    project: { name: string };
    wageAccrual?: { totalWageMinor: string };
  }>;
  paymentHistory: Array<{
    id: string;
    paymentRefNo: string;
    paymentDate: string;
    paymentType: string;
    paymentMethod: string;
    amountMinor: string;
  }>;
  wageRateHistory: Array<{
    id: string;
    dailyWageMinor: string;
    effectiveFrom: string;
    reason?: string;
  }>;
}

export function WorkerProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useAuth();
  const qc = useQueryClient();
  const currency = me?.context.currency ?? 'INR';
  const today = getOrgDateString(new Date(), me?.context.timezone ?? 'Asia/Kolkata');

  const [rateForm, setRateForm] = useState({ dailyWageMajor: '', effectiveFrom: today, reason: '' });
  const [adjForm, setAdjForm] = useState({ adjustmentDate: today, signedAmountMajor: '', reason: '' });

  const { data, isLoading } = useQuery<WorkerProfileResponse>({
    queryKey: ['worker', id],
    queryFn: () => api.get(`/workers/${id}`),
    enabled: Boolean(id),
  });

  const rateMut = useMutation({
    mutationFn: () => api.post(`/workers/${id}/wage-rates`, rateForm),
    onSuccess: () => {
      setRateForm({ dailyWageMajor: '', effectiveFrom: today, reason: '' });
      qc.invalidateQueries({ queryKey: ['worker', id] });
    },
  });

  const adjMut = useMutation({
    mutationFn: () => api.post(`/workers/${id}/adjustments`, adjForm),
    onSuccess: () => {
      setAdjForm({ adjustmentDate: today, signedAmountMajor: '', reason: '' });
      qc.invalidateQueries({ queryKey: ['worker', id] });
    },
  });

  if (isLoading || !data) return <LoadingSpinner label="Loading worker ledger..." />;
  const { worker: w, balances: b } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-teal-700">{w.workerCode}</span>
            <Badge tone="success">{w.employmentStatus}</Badge>
            <Badge>{w.category.name}</Badge>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">{w.fullName}</h1>
        </div>
        <div className="flex gap-2">
          <a
            href={`${API_BASE}/workers/${w.id}/statement?format=pdf`}
            className="inline-flex items-center gap-2 rounded-xl bg-zoltree-navy text-white px-4 py-2.5 text-xs font-semibold"
          >
            <Download className="h-4 w-4" /> Statement PDF
          </a>
          <a
            href={`${API_BASE}/workers/${w.id}/statement?format=xlsx`}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold"
          >
            <Download className="h-4 w-4" /> Excel
          </a>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-4"><div className="text-xs text-slate-500">Distinct Days Worked</div><div className="text-lg font-bold">{b.distinctWorkingDates} ({(b.totalUnitsMilli / 1000).toFixed(2)} units)</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Total Wages Earned</div><div className="text-lg font-bold">{fmtMoney(b.totalEarnedWagesMinor, currency)}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Total Paid</div><div className="text-lg font-bold text-emerald-700">{fmtMoney(b.totalWagePaymentsMinor, currency)}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Outstanding Payable</div><div className="text-lg font-bold text-amber-700">{fmtMoney(b.outstandingWagesMinor, currency)}</div></Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5">
          <h3 className="font-bold text-slate-900 mb-3">Project-Wise Earnings</h3>
          <div className="space-y-2 text-sm">
            {data.projectBreakdown.map((p) => (
              <div key={p.projectId} className="flex justify-between py-2 border-b border-slate-100">
                <span className="font-medium">{p.projectName}</span>
                <span className="tabular-nums">
                  Earned: {fmtMoney(p.earnedMinor, currency)} | Due: <strong>{fmtMoney(p.outstandingMinor, currency)}</strong>
                </span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5 space-y-4">
          <h3 className="font-bold text-slate-900">Update Wage Rate (Effective Dated)</h3>
          <p className="text-xs text-slate-500">Historical attendance records retain their original rate snapshot.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              rateMut.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
          >
            <Input
              label="New Daily Wage"
              type="number"
              step="0.01"
              required
              value={rateForm.dailyWageMajor}
              onChange={(e) => setRateForm({ ...rateForm, dailyWageMajor: e.target.value })}
            />
            <Input
              label="Effective From"
              type="date"
              required
              value={rateForm.effectiveFrom}
              onChange={(e) => setRateForm({ ...rateForm, effectiveFrom: e.target.value })}
            />
            <Button type="submit" disabled={rateMut.isPending}>
              Update Rate
            </Button>
          </form>
          <div className="text-xs space-y-1 pt-2 border-t border-slate-100">
            {data.wageRateHistory.map((r) => (
              <div key={r.id} className="flex justify-between text-slate-600">
                <span>Effective {r.effectiveFrom.slice(0, 10)} ({r.reason ?? 'Rate'})</span>
                <span className="font-mono font-bold">{fmtMoney(r.dailyWageMinor, currency)}/day</span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card className="p-5 space-y-4">
        <h3 className="font-bold text-slate-900">Authorized Wage Adjustment</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            adjMut.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <Input
            label="Date"
            type="date"
            value={adjForm.adjustmentDate}
            onChange={(e) => setAdjForm({ ...adjForm, adjustmentDate: e.target.value })}
          />
          <Input
            label="Signed Amount (+/-)"
            type="number"
            step="0.01"
            required
            placeholder="e.g. 200 or -150"
            value={adjForm.signedAmountMajor}
            onChange={(e) => setAdjForm({ ...adjForm, signedAmountMajor: e.target.value })}
          />
          <Input
            label="Mandatory Justification"
            required
            value={adjForm.reason}
            onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
          />
          <Button type="submit" disabled={adjMut.isPending}>
            Record Adjustment
          </Button>
        </form>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5">
          <h3 className="font-bold text-slate-900 mb-3">Date-Wise Attendance</h3>
          <div className="space-y-2 text-sm max-h-80 overflow-y-auto">
            {data.attendanceHistory.map((a) => (
              <div key={a.id} className="flex justify-between py-2 border-b border-slate-100">
                <div>
                  <strong>{a.attendanceDate.slice(0, 10)}</strong> • {a.project.name} ({a.attendanceType})
                </div>
                <span className="font-mono font-bold">{fmtMoney(a.wageAccrual?.totalWageMinor, currency)}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card className="p-5">
          <h3 className="font-bold text-slate-900 mb-3">Payment History</h3>
          <div className="space-y-2 text-sm max-h-80 overflow-y-auto">
            {data.paymentHistory.map((p) => (
              <div key={p.id} className="flex justify-between py-2 border-b border-slate-100">
                <div>
                  <span className="font-mono text-xs">{p.paymentRefNo}</span> • {p.paymentDate.slice(0, 10)} ({p.paymentType})
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono font-bold text-emerald-700">{fmtMoney(p.amountMinor, currency)}</span>
                  <a href={`${API_BASE}/worker-payments/${p.id}/receipt`} className="text-xs text-teal-700 hover:underline">
                    Receipt
                  </a>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
