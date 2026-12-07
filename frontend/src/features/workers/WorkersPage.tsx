import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { api, fmtMoney } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Card, EmptyState, Input, LoadingSpinner, Select } from '../../components/ui/primitives';

interface WorkerListItem {
  id: string;
  workerCode: string;
  fullName: string;
  category: { id: string; name: string };
  mobileNumber?: string | null;
  dailyWageMinor: string;
  employmentStatus: string;
  assignedProjects: Array<{ id: string; name: string }>;
  balances: {
    distinctWorkingDates: number;
    totalEarnedWagesMinor: string;
    totalWagePaymentsMinor: string;
    outstandingWagesMinor: string;
    outstandingAdvanceMinor: string;
  };
}

export function WorkersPage() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const currency = me?.context.currency ?? 'INR';

  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [balanceFilter, setBalanceFilter] = useState('ALL');
  const [showCreate, setShowCreate] = useState(false);

  const [form, setForm] = useState({
    fullName: '',
    categoryId: '',
    mobileNumber: '',
    dailyWageMajor: '',
    overtimeHourlyRateMajor: '',
    openingWageBalanceMajor: '',
    upiId: '',
    bankAccountNo: '',
    bankIfsc: '',
    assignedProjectIds: [] as string[],
  });

  const { data, isLoading } = useQuery<{ workers: WorkerListItem[] }>({
    queryKey: ['workers', search, categoryId, balanceFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (categoryId) qs.set('categoryId', categoryId);
      if (balanceFilter !== 'ALL') qs.set('balanceFilter', balanceFilter);
      return api.get(`/workers?${qs.toString()}`);
    },
  });

  const { data: catData } = useQuery<{ categories: Array<{ id: string; name: string }> }>({
    queryKey: ['worker-categories'],
    queryFn: () => api.get('/organization/worker-categories'),
  });

  const { data: projData } = useQuery<{ projects: Array<{ id: string; name: string }> }>({
    queryKey: ['projects'],
    queryFn: () => api.get('/projects'),
  });

  const createMut = useMutation({
    mutationFn: () =>
      api.post('/workers', {
        ...form,
        categoryId: form.categoryId || catData?.categories[0]?.id,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workers'] });
      setShowCreate(false);
      setForm({
        fullName: '',
        categoryId: '',
        mobileNumber: '',
        dailyWageMajor: '',
        overtimeHourlyRateMajor: '',
        openingWageBalanceMajor: '',
        upiId: '',
        bankAccountNo: '',
        bankIfsc: '',
        assignedProjectIds: [],
      });
    },
  });

  if (isLoading) return <LoadingSpinner label="Loading worker directory..." />;
  const workers = data?.workers ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Worker Master Directory</h1>
          <p className="text-sm text-slate-500">Single registration per worker across multiple construction sites</p>
        </div>
        <Button onClick={() => setShowCreate(!showCreate)}>
          <Plus className="h-4 w-4" /> Register Worker
        </Button>
      </div>

      {showCreate && (
        <Card className="p-5">
          <h2 className="text-base font-bold text-slate-900 mb-4">Register New Worker</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMut.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
          >
            <Input
              label="Full Name"
              required
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            />
            <Select
              label="Category"
              value={form.categoryId || catData?.categories[0]?.id || ''}
              onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
            >
              {catData?.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input
              label="Mobile Number"
              value={form.mobileNumber}
              onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
            />
            <Input
              label="Daily Wage"
              type="number"
              step="0.01"
              required
              value={form.dailyWageMajor}
              onChange={(e) => setForm({ ...form, dailyWageMajor: e.target.value })}
            />
            <Input
              label="Overtime Hourly Rate (Optional)"
              type="number"
              step="0.01"
              value={form.overtimeHourlyRateMajor}
              onChange={(e) => setForm({ ...form, overtimeHourlyRateMajor: e.target.value })}
            />
            <Input
              label="Opening Wage Balance (Optional)"
              type="number"
              step="0.01"
              value={form.openingWageBalanceMajor}
              onChange={(e) => setForm({ ...form, openingWageBalanceMajor: e.target.value })}
            />
            <Input
              label="UPI ID (Encrypted)"
              value={form.upiId}
              onChange={(e) => setForm({ ...form, upiId: e.target.value })}
            />
            <Input
              label="Bank A/C (Encrypted)"
              value={form.bankAccountNo}
              onChange={(e) => setForm({ ...form, bankAccountNo: e.target.value })}
            />
            <Input
              label="IFSC"
              value={form.bankIfsc}
              onChange={(e) => setForm({ ...form, bankIfsc: e.target.value })}
            />
            <div className="sm:col-span-2 lg:col-span-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-600 mb-2">
                Assign Projects
              </div>
              <div className="flex flex-wrap gap-2">
                {projData?.projects.map((p) => {
                  const active = form.assignedProjectIds.includes(p.id);
                  return (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          assignedProjectIds: active
                            ? prev.assignedProjectIds.filter((id) => id !== p.id)
                            : [...prev.assignedProjectIds, p.id],
                        }))
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                        active ? 'bg-zoltree-navy text-white border-zoltree-navy' : 'bg-white border-slate-300'
                      }`}
                    >
                      {p.name}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="sm:col-span-2 lg:col-span-3 flex gap-2">
              <Button type="submit" disabled={createMut.isPending}>
                Save Worker
              </Button>
              <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-3.5" />
          <input
            className="w-full min-h-[44px] pl-10 pr-3 rounded-xl border border-slate-300 text-sm"
            placeholder="Search name, code, mobile..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">All Categories</option>
          {catData?.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select value={balanceFilter} onChange={(e) => setBalanceFilter(e.target.value)}>
          <option value="ALL">All Balances</option>
          <option value="PENDING">Pending Wages</option>
          <option value="SETTLED">Settled</option>
          <option value="ADVANCE">Advance Balance</option>
        </Select>
      </Card>

      {workers.length === 0 ? (
        <EmptyState title="No workers matched" description="Register workers or clear your filters." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-600">
                <th className="p-3.5">Worker</th>
                <th className="p-3.5">Category</th>
                <th className="p-3.5">Projects</th>
                <th className="p-3.5 text-right">Daily Wage</th>
                <th className="p-3.5 text-right">Days</th>
                <th className="p-3.5 text-right">Outstanding</th>
                <th className="p-3.5 text-right">Advance</th>
              </tr>
            </thead>
            <tbody>
              {workers.map((w) => (
                <tr key={w.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="p-3.5">
                    <Link to={`/workers/${w.id}`} className="font-bold text-zoltree-navy hover:underline">
                      {w.fullName}
                    </Link>
                    <div className="text-xs font-mono text-slate-500">{w.workerCode}</div>
                  </td>
                  <td className="p-3.5"><Badge>{w.category.name}</Badge></td>
                  <td className="p-3.5 text-xs text-slate-600">
                    {w.assignedProjects.map((p) => p.name).join(', ') || '-'}
                  </td>
                  <td className="p-3.5 text-right tabular-nums">{fmtMoney(w.dailyWageMinor, currency)}</td>
                  <td className="p-3.5 text-right tabular-nums">{w.balances.distinctWorkingDates}</td>
                  <td className="p-3.5 text-right font-bold tabular-nums text-amber-700">
                    {fmtMoney(w.balances.outstandingWagesMinor, currency)}
                  </td>
                  <td className="p-3.5 text-right tabular-nums">
                    {fmtMoney(w.balances.outstandingAdvanceMinor, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
