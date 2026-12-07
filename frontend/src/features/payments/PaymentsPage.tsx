import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getOrgDateString } from '@zoltree/shared';
import { api, API_BASE, fmtMoney } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Card, Input, LoadingSpinner, Select } from '../../components/ui/primitives';

export function PaymentsPage() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const currency = me?.context.currency ?? 'INR';
  const today = getOrgDateString(new Date(), me?.context.timezone ?? 'Asia/Kolkata');

  const [workerId, setWorkerId] = useState('');
  const [amountMajor, setAmountMajor] = useState('');
  const [paymentDate, setPaymentDate] = useState(today);
  const [paymentType, setPaymentType] = useState<'WAGE_SETTLEMENT' | 'ADVANCE'>('WAGE_SETTLEMENT');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'UPI' | 'BANK_TRANSFER'>('CASH');
  const [allocationStrategy, setAllocationStrategy] = useState<'FIFO_OLDEST' | 'SINGLE_PROJECT' | 'ADVANCE'>('FIFO_OLDEST');
  const [projectId, setProjectId] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const { data: workersData } = useQuery<{
    workers: Array<{ id: string; fullName: string; workerCode: string; balances: { outstandingWagesMinor: string } }>;
  }>({
    queryKey: ['workers'],
    queryFn: () => api.get('/workers'),
  });

  const { data: projData } = useQuery<{ projects: Array<{ id: string; name: string }> }>({
    queryKey: ['projects'],
    queryFn: () => api.get('/projects'),
  });

  const activeWorkerId = workerId || workersData?.workers[0]?.id || '';

  const { data: preview } = useQuery<{
    totalWagesEarnedMinor: string;
    alreadyPaidMinor: string;
    outstandingWagesMinor: string;
    outstandingAdvanceMinor: string;
  }>({
    queryKey: ['worker-payment-preview', activeWorkerId],
    queryFn: () => api.post('/worker-payments/preview', { workerId: activeWorkerId }),
    enabled: Boolean(activeWorkerId),
  });

  const { data: paymentsData, isLoading } = useQuery<{
    payments: Array<{
      id: string;
      paymentRefNo: string;
      paymentDate: string;
      amountMinor: string;
      paymentType: string;
      paymentMethod: string;
      worker: { fullName: string; workerCode: string };
      allocations: Array<{ project: { name: string }; allocatedAmountMinor: string }>;
    }>;
  }>({
    queryKey: ['worker-payments'],
    queryFn: () => api.get('/worker-payments'),
  });

  const payMut = useMutation({
    mutationFn: () =>
      api.post('/worker-payments', {
        workerId: activeWorkerId,
        paymentDate,
        amountMajor,
        paymentType,
        paymentMethod,
        allocationStrategy: paymentType === 'ADVANCE' ? 'ADVANCE' : allocationStrategy,
        projectId: projectId || undefined,
      }),
    onSuccess: () => {
      setMsg('Payment recorded atomically without duplicating labour expenses.');
      setAmountMajor('');
      qc.invalidateQueries({ queryKey: ['worker-payments'] });
      qc.invalidateQueries({ queryKey: ['worker-payment-preview', activeWorkerId] });
      qc.invalidateQueries({ queryKey: ['workers'] });
    },
    onError: (err: Error) => setMsg(err.message),
  });

  if (isLoading) return <LoadingSpinner label="Loading payments..." />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Worker Wage Settlements & Advances</h1>
        <p className="text-sm text-slate-500">Settle wages across projects or FIFO oldest accruals with PDF receipts</p>
      </div>

      {msg && (
        <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-3 text-sm text-teal-800">{msg}</div>
      )}

      <Card className="p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Select label="Worker" value={activeWorkerId} onChange={(e) => setWorkerId(e.target.value)}>
            {workersData?.workers.map((w) => (
              <option key={w.id} value={w.id}>
                {w.fullName} ({w.workerCode}) — Due {fmtMoney(w.balances.outstandingWagesMinor, currency)}
              </option>
            ))}
          </Select>
          <Select
            label="Payment Type"
            value={paymentType}
            onChange={(e) => setPaymentType(e.target.value as 'WAGE_SETTLEMENT' | 'ADVANCE')}
          >
            <option value="WAGE_SETTLEMENT">Wage Settlement</option>
            <option value="ADVANCE">Worker Advance</option>
          </Select>
          <Select
            label="Allocation Strategy"
            value={allocationStrategy}
            onChange={(e) => setAllocationStrategy(e.target.value as 'FIFO_OLDEST' | 'SINGLE_PROJECT')}
          >
            <option value="FIFO_OLDEST">Oldest Unpaid Wages First (FIFO)</option>
            <option value="SINGLE_PROJECT">Allocate to Specific Project</option>
          </Select>
        </div>

        {preview && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-slate-50 p-3.5 text-xs">
            <div>Total Earned: <strong>{fmtMoney(preview.totalWagesEarnedMinor, currency)}</strong></div>
            <div>Already Paid: <strong>{fmtMoney(preview.alreadyPaidMinor, currency)}</strong></div>
            <div>Outstanding: <strong className="text-amber-700">{fmtMoney(preview.outstandingWagesMinor, currency)}</strong></div>
            <div>Advances: <strong>{fmtMoney(preview.outstandingAdvanceMinor, currency)}</strong></div>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            payMut.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <Input
            label="Amount"
            type="number"
            step="0.01"
            required
            value={amountMajor}
            onChange={(e) => setAmountMajor(e.target.value)}
          />
          <Input
            label="Payment Date"
            type="date"
            value={paymentDate}
            onChange={(e) => setPaymentDate(e.target.value)}
          />
          <Select
            label="Method"
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as 'CASH' | 'UPI' | 'BANK_TRANSFER')}
          >
            <option value="CASH">Cash</option>
            <option value="UPI">UPI</option>
            <option value="BANK_TRANSFER">Bank Transfer</option>
          </Select>
          {(allocationStrategy === 'SINGLE_PROJECT' || paymentType === 'ADVANCE') && (
            <Select label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Select Project</option>
              {projData?.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
          <Button type="submit" disabled={payMut.isPending}>
            {payMut.isPending ? 'Recording...' : 'Confirm Payment'}
          </Button>
        </form>
      </Card>

      <Card className="p-5">
        <h3 className="font-bold text-slate-900 mb-3">Recent Worker Payments</h3>
        <div className="space-y-2 text-sm">
          {paymentsData?.payments.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between py-2.5 border-b border-slate-100 gap-2">
              <div>
                <span className="font-mono text-xs text-teal-700">{p.paymentRefNo}</span> •{' '}
                <strong>{p.worker.fullName}</strong> ({p.paymentDate.slice(0, 10)}) •{' '}
                <Badge>{p.paymentType}</Badge>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono font-bold">{fmtMoney(p.amountMinor, currency)}</span>
                <a
                  href={`${API_BASE}/worker-payments/${p.id}/receipt`}
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  Receipt PDF
                </a>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
