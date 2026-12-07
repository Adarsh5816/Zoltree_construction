import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Plus, Search, Users } from 'lucide-react';
import { hasPermission } from '@zoltree/shared';
import { api, fmtMoney } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Card, EmptyState, Input, LoadingSpinner, Select } from '../../components/ui/primitives';

interface ProjectItem {
  id: string;
  referenceNo: string;
  name: string;
  projectType: string;
  status: string;
  estimatedBudgetMinor: string;
  contractAmountMinor: string;
  googleMapsUrl?: string | null;
  _count: { assignedWorkers: number };
}

export function ProjectsPage() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    referenceNo: '',
    name: '',
    projectType: 'Residential Building',
    estimatedBudgetMajor: '',
    contractAmountMajor: '',
    billingMethod: 'COST_PLUS',
    ownerName: '',
    ownerPhone: '',
  });

  const canCreate = hasPermission(me?.context.orgRole, 'projects:create');

  const { data, isLoading } = useQuery<{ projects: ProjectItem[] }>({
    queryKey: ['projects', search],
    queryFn: () => api.get(`/projects${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  });

  const createMut = useMutation({
    mutationFn: () => api.post('/projects', form),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      setShowForm(false);
      setForm({
        referenceNo: '',
        name: '',
        projectType: 'Residential Building',
        estimatedBudgetMajor: '',
        contractAmountMajor: '',
        billingMethod: 'COST_PLUS',
        ownerName: '',
        ownerPhone: '',
      });
    },
  });

  if (isLoading) return <LoadingSpinner label="Loading projects..." />;

  const projects = data?.projects ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Projects & Construction Sites</h1>
          <p className="text-sm text-slate-500">Manage active sites, weekly calendars, attendance, accounts & GPS</p>
        </div>
        {canCreate && (
          <Button onClick={() => setShowForm(!showForm)}>
            <Plus className="h-4 w-4" /> New Project
          </Button>
        )}
      </div>

      {showForm && (
        <Card className="p-5">
          <h2 className="text-base font-bold text-slate-900 mb-4">Create Construction Project</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMut.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
          >
            <Input
              label="Reference #"
              required
              placeholder="PRJ-103"
              value={form.referenceNo}
              onChange={(e) => setForm({ ...form, referenceNo: e.target.value })}
            />
            <Input
              label="Project Name"
              required
              placeholder="Greenwood Heights"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <Input
              label="Project Type"
              value={form.projectType}
              onChange={(e) => setForm({ ...form, projectType: e.target.value })}
            />
            <Input
              label="Estimated Budget"
              type="number"
              step="0.01"
              value={form.estimatedBudgetMajor}
              onChange={(e) => setForm({ ...form, estimatedBudgetMajor: e.target.value })}
            />
            <Input
              label="Contract Amount"
              type="number"
              step="0.01"
              value={form.contractAmountMajor}
              onChange={(e) => setForm({ ...form, contractAmountMajor: e.target.value })}
            />
            <Select
              label="Billing Method"
              value={form.billingMethod}
              onChange={(e) => setForm({ ...form, billingMethod: e.target.value })}
            >
              <option value="FIXED_PRICE">Fixed Price</option>
              <option value="COST_PLUS">Cost Plus</option>
              <option value="ITEM_RATE">Item Rate</option>
              <option value="MILESTONE">Milestone</option>
            </Select>
            <Input
              label="Owner Name (Optional)"
              value={form.ownerName}
              onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
            />
            <Input
              label="Owner Phone (Optional)"
              value={form.ownerPhone}
              onChange={(e) => setForm({ ...form, ownerPhone: e.target.value })}
            />
            <div className="flex items-end gap-2">
              <Button type="submit" disabled={createMut.isPending}>
                {createMut.isPending ? 'Saving...' : 'Create Project'}
              </Button>
              <Button type="button" variant="outline" onClick={() => setShowForm(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      <div className="relative max-w-md">
        <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-3.5" />
        <input
          className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-slate-300 bg-white text-sm"
          placeholder="Search projects by name or reference..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {projects.length === 0 ? (
        <EmptyState
          title="No projects found"
          description="Create your first construction project to start tracking attendance, purchases & site accounts."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {projects.map((p) => (
            <Link key={p.id} to={`/projects/${p.id}`}>
              <Card className="p-5 hover:border-teal-500 transition h-full flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-bold text-teal-700">{p.referenceNo}</span>
                    <Badge tone={p.status === 'ACTIVE' ? 'success' : 'neutral'}>{p.status}</Badge>
                  </div>
                  <h3 className="mt-2 text-lg font-bold text-slate-900">{p.name}</h3>
                  <p className="text-xs text-slate-500">{p.projectType}</p>
                </div>

                <div className="mt-4 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                  <span className="flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" /> {p._count.assignedWorkers} workers
                  </span>
                  <span className="font-semibold tabular-nums">
                    Budget: {fmtMoney(p.estimatedBudgetMinor, me?.context.currency)}
                  </span>
                  {p.googleMapsUrl && <MapPin className="h-3.5 w-3.5 text-emerald-600" />}
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
