import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Pencil } from 'lucide-react';
import { getOrgDateString } from '@zoltree/shared';
import { api, API_BASE, fmtMoney } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Card, Input, LoadingSpinner, Select } from '../../components/ui/primitives';

interface WorkerProfileResponse {
  worker: {
    id: string;
    workerCode: string;
    fullName: string;
    category: { id: string; name: string };
    mobileNumber?: string | null;
    address?: string | null;
    notes?: string | null;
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
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({
    fullName: '',
    categoryId: '',
    mobileNumber: '',
    address: '',
    employmentStatus: 'ACTIVE',
    notes: '',
  });

  const { data, isLoading } = useQuery<WorkerProfileResponse>({
    queryKey: ['worker', id],
    queryFn: () => api.get(`/workers/${id}`),
    enabled: Boolean(id),
  });

  const { data: catData } = useQuery<{ categories: Array<{ id: string; name: string }> }>({
    queryKey: ['worker-categories'],
    queryFn: () => api.get('/organization/worker-categories'),
  });

  const editMut = useMutation({
    mutationFn: () =>
      api.patch(`/workers/${id}`, {
        fullName: editForm.fullName,
        categoryId: editForm.categoryId,
        mobileNumber: editForm.mobileNumber || null,
        address: editForm.address || null,
        employmentStatus: editForm.employmentStatus,
        notes: editForm.notes || null,
      }),
    onSuccess: () => {
      setEditing(false);
      qc.invalidateQueries({ queryKey: ['worker', id] });
      qc.invalidateQueries({ queryKey: ['workers'] });
    },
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
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setEditForm({
                fullName: w.fullName,
                categoryId: w.category.id,
                mobileNumber: w.mobileNumber ?? '',
                address: w.address ?? '',
                employmentStatus: w.employmentStatus,
                notes: w.notes ?? '',
              });
              setEditing(!editing);
            }}
          >
            <Pencil className="h-4 w-4" /> Edit Worker
          </Button>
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

      {editing && (
        <Card className="p-5 border-2 border-zoltree-navy">
          <h3 className="font-bold text-slate-900 mb-3">Edit Worker Details</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              editMut.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
          >
            <Input
              label="Full Name"
              required
              value={editForm.fullName}
              onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
            />
            <Select
              label="Category"
              value={editForm.categoryId}
              onChange={(e) => setEditForm({ ...editForm, categoryId: e.target.value })}
            >
              {catData?.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input
              label="Mobile Number"
              value={editForm.mobileNumber}
              onChange={(e) => setEditForm({ ...editForm, mobileNumber: e.target.value })}
            />
            <Select
              label="Employment Status"
              value={editForm.employmentStatus}
              onChange={(e) => setEditForm({ ...editForm, employmentStatus: e.target.value })}
            >
              <option value="ACTIVE">ACTIVE</option>
              <option value="INACTIVE">INACTIVE</option>
              <option value="ON_HOLD">ON_HOLD</option>
            </Select>
            <Input
              label="Address"
              value={editForm.address}
              onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
            />
            <Input
              label="Notes"
              value={editForm.notes}
              onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
            />
            <div className="sm:col-span-2 lg:col-span-3 flex gap-2">
              <Button type="submit" disabled={editMut.isPending}>
                {editMut.isPending ? 'Saving...' : 'Save Worker Details'}
              </Button>
              <Button type="button" variant="outline" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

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
