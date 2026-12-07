import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Search, Users } from 'lucide-react';
import { getOrgDateString } from '@zoltree/shared';
import { api, fmtMoney } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Card, Input, Select } from '../../components/ui/primitives';

interface WorkerOption {
  id: string;
  workerCode: string;
  fullName: string;
  category: { id: string; name: string };
  dailyWageMinor: string;
  overtimeHourlyRateMinor?: string | null;
  assignedProjects: Array<{ id: string; name: string }>;
}

interface SelectedEntry {
  attendanceType: 'FULL_DAY' | 'HALF_DAY' | 'HOURLY' | 'ABSENT' | 'CUSTOM';
  hoursWorked?: string;
  overtimeHours?: string;
  allowanceMajor?: string;
  specialAdjustmentMajor?: string;
  notes?: string;
  isCrossProjectException?: boolean;
  exceptionReason?: string;
}

interface PreviewResponse {
  lines: Array<{
    workerId: string;
    workerCode: string;
    workerName: string;
    categoryName: string;
    attendanceType: string;
    unitsMilli: number;
    totalWageMinor: string;
    existingSameProject: boolean;
    crossProjectConflict: boolean;
    conflictProjects: Array<{ projectId: string; projectName: string; unitsMilli: number }>;
    canOverrideConflict: boolean;
  }>;
  totalWorkers: number;
  totalUnitsMilli: number;
  totalWagesMinor: string;
  hasBlockingErrors: boolean;
}

export function AttendanceRunner({ projectId, initialDate }: { projectId: string; initialDate?: string }) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const currency = me?.context.currency ?? 'INR';
  const today = getOrgDateString(new Date(), me?.context.timezone ?? 'Asia/Kolkata');

  const [mode, setMode] = useState<'INDIVIDUAL' | 'GROUP'>('INDIVIDUAL');
  const [attendanceDate, setAttendanceDate] = useState(initialDate ?? today);
  const [scope, setScope] = useState<'PROJECT' | 'ALL'>('ALL');

  useEffect(() => {
    if (initialDate) {
      setAttendanceDate(initialDate);
      setPreviewData(null);
    }
  }, [initialDate]);
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [selected, setSelected] = useState<Record<string, SelectedEntry>>({});
  const [previewData, setPreviewData] = useState<PreviewResponse | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Mode B Group Labour state
  const [groupForm, setGroupForm] = useState({
    categoryId: '',
    subcontractor: '',
    headcount: '4',
    ratePerHeadMajor: '',
    totalAmountMajor: '',
    notes: '',
  });

  const { data: workersData } = useQuery<{ workers: WorkerOption[] }>({
    queryKey: ['workers', 'attendance-picker', scope === 'PROJECT' ? projectId : 'all'],
    queryFn: () =>
      api.get(`/workers?status=ACTIVE${scope === 'PROJECT' ? `&projectId=${projectId}` : ''}`),
  });

  const { data: catData } = useQuery<{ categories: Array<{ id: string; name: string }> }>({
    queryKey: ['worker-categories'],
    queryFn: () => api.get('/organization/worker-categories'),
  });

  const workers = useMemo(() => {
    const list = workersData?.workers ?? [];
    return list.filter((w) => {
      if (categoryId && w.category.id !== categoryId) return false;
      if (search) {
        const q = search.toLowerCase();
        return (
          w.fullName.toLowerCase().includes(q) ||
          w.workerCode.toLowerCase().includes(q) ||
          w.category.name.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [workersData, categoryId, search]);

  const toggleWorker = (id: string) => {
    setPreviewData(null);
    setSelected((prev) => {
      const next = { ...prev };
      if (next[id]) delete next[id];
      else next[id] = { attendanceType: 'FULL_DAY' };
      return next;
    });
  };

  const selectAllVisible = () => {
    setPreviewData(null);
    setSelected((prev) => {
      const next = { ...prev };
      for (const w of workers) {
        if (!next[w.id]) next[w.id] = { attendanceType: 'FULL_DAY' };
      }
      return next;
    });
  };

  const copyPrevMut = useMutation({
    mutationFn: () =>
      api.get<{ entries: Array<{ workerId: string; attendanceType: SelectedEntry['attendanceType'] }> }>(
        `/projects/${projectId}/attendance/previous-day?date=${attendanceDate}`
      ),
    onSuccess: (res) => {
      const next: Record<string, SelectedEntry> = {};
      for (const e of res.entries) {
        next[e.workerId] = { attendanceType: e.attendanceType };
      }
      setSelected(next);
      setPreviewData(null);
    },
  });

  const buildItemsPayload = () =>
    Object.entries(selected).map(([workerId, entry]) => ({
      workerId,
      attendanceType: entry.attendanceType,
      hoursWorked: entry.hoursWorked,
      overtimeHours: entry.overtimeHours,
      allowanceMajor: entry.allowanceMajor,
      specialAdjustmentMajor: entry.specialAdjustmentMajor,
      notes: entry.notes,
      isCrossProjectException: entry.isCrossProjectException,
      exceptionReason: entry.exceptionReason,
    }));

  const previewMut = useMutation({
    mutationFn: () =>
      api.post<PreviewResponse>(`/projects/${projectId}/attendance/preview`, {
        attendanceDate,
        items: buildItemsPayload(),
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setPreviewData(res);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const commitMut = useMutation({
    mutationFn: () =>
      api.post<{ referenceNo: string; count: number; totalWagesMinor: string }>(
        `/projects/${projectId}/attendance/batch`,
        {
          attendanceDate,
          items: buildItemsPayload(),
        }
      ),
    onSuccess: (res) => {
      setErrorMsg(null);
      setSuccessMsg(
        `Saved ${res.count} attendance entries (${res.referenceNo}) • Total Wages: ${fmtMoney(res.totalWagesMinor, currency)}`
      );
      setSelected({});
      setPreviewData(null);
      qc.invalidateQueries({ queryKey: ['project', projectId] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['workers'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const groupMut = useMutation({
    mutationFn: () =>
      api.post(`/projects/${projectId}/group-labour`, {
        expenseDate: attendanceDate,
        categoryId: groupForm.categoryId || catData?.categories[0]?.id,
        subcontractor: groupForm.subcontractor,
        headcount: Number(groupForm.headcount),
        ratePerHeadMajor: groupForm.ratePerHeadMajor || undefined,
        totalAmountMajor: groupForm.totalAmountMajor || undefined,
        notes: groupForm.notes,
      }),
    onSuccess: () => {
      setSuccessMsg('Group labour expense recorded separately from individual worker ledgers.');
      setGroupForm({
        categoryId: '',
        subcontractor: '',
        headcount: '4',
        ratePerHeadMajor: '',
        totalAmountMajor: '',
        notes: '',
      });
      qc.invalidateQueries({ queryKey: ['project', projectId] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  return (
    <div className="space-y-4">
      {/* Mode Switcher & Date */}
      <Card className="p-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label="Attendance Date"
            type="date"
            value={attendanceDate}
            onChange={(e) => {
              setAttendanceDate(e.target.value);
              setPreviewData(null);
            }}
          />
          <div className="flex rounded-xl border border-slate-200 p-1 bg-slate-100">
            <button
              type="button"
              onClick={() => setMode('INDIVIDUAL')}
              className={`px-3 py-2 rounded-lg text-xs font-semibold ${
                mode === 'INDIVIDUAL' ? 'bg-zoltree-navy text-white' : 'text-slate-600'
              }`}
            >
              Mode A: Individual Workers
            </button>
            <button
              type="button"
              onClick={() => setMode('GROUP')}
              className={`px-3 py-2 rounded-lg text-xs font-semibold ${
                mode === 'GROUP' ? 'bg-zoltree-navy text-white' : 'text-slate-600'
              }`}
            >
              Mode B: Group Labour
            </button>
          </div>
        </div>
      </Card>

      {successMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800 font-medium">
          {successMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 font-medium">
          {errorMsg}
        </div>
      )}

      {mode === 'GROUP' ? (
        <Card className="p-5">
          <h3 className="text-base font-bold text-slate-900 mb-1">
            Mode B: Anonymous / Subcontracted Group Labour
          </h3>
          <p className="text-xs text-slate-500 mb-4">
            Tracked separately from individual worker wage balances to prevent duplicate labour charges.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              groupMut.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
          >
            <Select
              label="Category"
              value={groupForm.categoryId || catData?.categories[0]?.id || ''}
              onChange={(e) => setGroupForm({ ...groupForm, categoryId: e.target.value })}
            >
              {catData?.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input
              label="Subcontractor / Maistry (Optional)"
              value={groupForm.subcontractor}
              onChange={(e) => setGroupForm({ ...groupForm, subcontractor: e.target.value })}
            />
            <Input
              label="Headcount"
              type="number"
              min="1"
              required
              value={groupForm.headcount}
              onChange={(e) => setGroupForm({ ...groupForm, headcount: e.target.value })}
            />
            <Input
              label="Rate Per Head (Optional)"
              type="number"
              step="0.01"
              value={groupForm.ratePerHeadMajor}
              onChange={(e) => setGroupForm({ ...groupForm, ratePerHeadMajor: e.target.value })}
            />
            <Input
              label="Total Amount (if not using rate)"
              type="number"
              step="0.01"
              value={groupForm.totalAmountMajor}
              onChange={(e) => setGroupForm({ ...groupForm, totalAmountMajor: e.target.value })}
            />
            <Input
              label="Notes"
              value={groupForm.notes}
              onChange={(e) => setGroupForm({ ...groupForm, notes: e.target.value })}
            />
            <div className="sm:col-span-2 lg:col-span-3">
              <Button type="submit" disabled={groupMut.isPending}>
                {groupMut.isPending ? 'Saving...' : 'Save Group Labour Expense'}
              </Button>
            </div>
          </form>
        </Card>
      ) : (
        <>
          {/* Filter & Action Toolbar */}
          <Card className="p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-3.5" />
                <input
                  className="w-full min-h-[44px] pl-10 pr-3 rounded-xl border border-slate-300 text-sm"
                  placeholder="Search worker name or code..."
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
              <Select value={scope} onChange={(e) => setScope(e.target.value as 'PROJECT' | 'ALL')}>
                <option value="ALL">All Created Workers</option>
                <option value="PROJECT">Project Assigned Workers</option>
              </Select>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={selectAllVisible}>
                <Users className="h-3.5 w-3.5" /> Select All ({workers.length})
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setSelected({});
                  setPreviewData(null);
                }}
              >
                Clear
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => copyPrevMut.mutate()}
                disabled={copyPrevMut.isPending}
              >
                <Copy className="h-3.5 w-3.5" /> Copy Previous Day
              </Button>
            </div>
          </Card>

          {/* Multi-select Worker Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {workers.map((w) => {
              const sel = selected[w.id];
              const isSel = Boolean(sel);
              return (
                <Card
                  key={w.id}
                  className={`p-4 transition ${
                    isSel ? 'border-teal-600 ring-2 ring-teal-500/20 bg-teal-50/20' : ''
                  }`}
                >
                  <div
                    onClick={() => toggleWorker(w.id)}
                    className="flex items-center justify-between cursor-pointer min-h-[44px]"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`h-6 w-6 rounded-lg flex items-center justify-center border ${
                          isSel
                            ? 'bg-teal-600 border-teal-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {isSel && <Check className="h-4 w-4" />}
                      </div>
                      <div>
                        <div className="font-semibold text-slate-900">
                          {w.fullName}{' '}
                          <span className="text-xs font-mono text-slate-500">({w.workerCode})</span>
                        </div>
                        <div className="text-xs text-slate-500">
                          {w.category.name} • {fmtMoney(w.dailyWageMinor, currency)}/day
                        </div>
                      </div>
                    </div>
                    {isSel && <Badge tone="info">{sel.attendanceType.replace('_', ' ')}</Badge>}
                  </div>

                  {isSel && (
                    <div className="mt-3 pt-3 border-t border-slate-200 space-y-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {(['FULL_DAY', 'HALF_DAY', 'HOURLY', 'ABSENT'] as const).map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => {
                              setPreviewData(null);
                              setSelected((p) => ({ ...p, [w.id]: { ...p[w.id], attendanceType: t } }));
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                              sel.attendanceType === t
                                ? 'bg-zoltree-navy text-white'
                                : 'bg-white border border-slate-300 text-slate-700'
                            }`}
                          >
                            {t.replace('_', ' ')}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {sel.attendanceType === 'HOURLY' && (
                          <input
                            type="number"
                            step="0.5"
                            placeholder="Hours"
                            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                            value={sel.hoursWorked ?? ''}
                            onChange={(e) =>
                              setSelected((p) => ({
                                ...p,
                                [w.id]: { ...p[w.id], hoursWorked: e.target.value },
                              }))
                            }
                          />
                        )}
                        <input
                          type="number"
                          step="0.5"
                          placeholder="OT Hrs"
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          value={sel.overtimeHours ?? ''}
                          onChange={(e) =>
                            setSelected((p) => ({
                              ...p,
                              [w.id]: { ...p[w.id], overtimeHours: e.target.value },
                            }))
                          }
                        />
                        <input
                          type="number"
                          step="1"
                          placeholder="Allowance"
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          value={sel.allowanceMajor ?? ''}
                          onChange={(e) =>
                            setSelected((p) => ({
                              ...p,
                              [w.id]: { ...p[w.id], allowanceMajor: e.target.value },
                            }))
                          }
                        />
                      </div>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>

          {/* Sticky Preview / Commit Bar */}
          {Object.keys(selected).length > 0 && (
            <Card className="p-4 border-zoltree-navy bg-white sticky bottom-20 lg:bottom-4 shadow-lg">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm">
                  <span className="font-bold text-slate-900">
                    {Object.keys(selected).length} workers selected
                  </span>{' '}
                  for <span className="font-mono">{attendanceDate}</span>
                </div>
                <Button onClick={() => previewMut.mutate()} disabled={previewMut.isPending}>
                  {previewMut.isPending ? 'Calculating...' : 'Review Wages & Conflicts'}
                </Button>
              </div>
            </Card>
          )}

          {/* Confirmation Summary Modal/Card */}
          {previewData && (
            <Card className="p-5 border-2 border-teal-600">
              <h3 className="text-base font-bold text-slate-900 mb-3">
                Confirm Attendance & Wage Accruals
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="py-2">Worker</th>
                      <th className="py-2">Type</th>
                      <th className="py-2 text-right">Units</th>
                      <th className="py-2 text-right">Wage</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewData.lines.map((l) => (
                      <tr key={l.workerId} className="border-b border-slate-100">
                        <td className="py-2 font-medium">
                          {l.workerName} <span className="text-xs text-slate-400">({l.workerCode})</span>
                        </td>
                        <td className="py-2">{l.attendanceType}</td>
                        <td className="py-2 text-right tabular-nums">{(l.unitsMilli / 1000).toFixed(2)}</td>
                        <td className="py-2 text-right font-semibold tabular-nums">
                          {fmtMoney(l.totalWageMinor, currency)}
                        </td>
                        <td className="py-2">
                          {l.existingSameProject ? (
                            <Badge tone="danger">Duplicate on date</Badge>
                          ) : l.crossProjectConflict ? (
                            <div className="space-y-1">
                              <Badge tone="warning">
                                Cross-project ({l.conflictProjects.map((c) => c.projectName).join(', ')})
                              </Badge>
                              {l.canOverrideConflict && (
                                <input
                                  placeholder="Exception reason (Manager/Owner)"
                                  className="block w-full rounded border border-amber-300 px-2 py-1 text-xs"
                                  value={selected[l.workerId]?.exceptionReason ?? ''}
                                  onChange={(e) =>
                                    setSelected((p) => ({
                                      ...p,
                                      [l.workerId]: {
                                        ...p[l.workerId],
                                        isCrossProjectException: true,
                                        exceptionReason: e.target.value,
                                      },
                                    }))
                                  }
                                />
                              )}
                            </div>
                          ) : (
                            <Badge tone="success">Ready</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div className="text-sm font-bold text-slate-900">
                  Total Workers: {previewData.totalWorkers} • Units:{' '}
                  {(previewData.totalUnitsMilli / 1000).toFixed(2)} • Total Wages:{' '}
                  <span className="text-emerald-700">{fmtMoney(previewData.totalWagesMinor, currency)}</span>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setPreviewData(null)}>
                    Edit Selection
                  </Button>
                  <Button
                    onClick={() => commitMut.mutate()}
                    disabled={commitMut.isPending}
                  >
                    {commitMut.isPending ? 'Saving Atomically...' : 'Confirm & Save Attendance'}
                  </Button>
                </div>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
