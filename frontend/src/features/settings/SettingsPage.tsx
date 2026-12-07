import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Card, Input, Select } from '../../components/ui/primitives';

export function SettingsPage() {
  const { me, refreshMe } = useAuth();
  const qc = useQueryClient();
  const isOwner = me?.context.orgRole === 'OWNER';

  const [pairing, setPairing] = useState<{ code: string; expiresAt: string } | null>(null);
  const [catName, setCatName] = useState('');
  const [orgForm, setOrgForm] = useState({
    name: me?.organization?.name ?? '',
    gstin: me?.organization?.gstin ?? '',
    currency: me?.organization?.currency ?? 'INR',
    timezone: me?.organization?.timezone ?? 'Asia/Kolkata',
    invoicePrefix: me?.organization?.invoicePrefix ?? 'ZSB',
    bankName: me?.organization?.bankName ?? '',
    bankIfsc: me?.organization?.bankIfsc ?? '',
  });
  const [memberForm, setMemberForm] = useState({
    fullName: '',
    email: '',
    password: '',
    role: 'SITE_SUPERVISOR',
  });

  const { data: membersData } = useQuery<{
    members: Array<{
      id: string;
      role: string;
      isActive: boolean;
      user: { fullName: string; email: string };
    }>;
  }>({
    queryKey: ['org-members'],
    queryFn: () => api.get('/organization/members'),
    enabled: me?.context.orgRole !== 'CLIENT',
  });

  const pairMut = useMutation({
    mutationFn: () => api.post<{ code: string; expiresAt: string }>('/auth/telegram-pairing-code'),
    onSuccess: (res) => setPairing(res),
  });

  const updateOrgMut = useMutation({
    mutationFn: () => api.patch('/organization', orgForm),
    onSuccess: () => refreshMe(),
  });

  const addCatMut = useMutation({
    mutationFn: () => api.post('/organization/worker-categories', { name: catName }),
    onSuccess: () => {
      setCatName('');
      qc.invalidateQueries({ queryKey: ['worker-categories'] });
    },
  });

  const addMemberMut = useMutation({
    mutationFn: () => api.post('/organization/members', memberForm),
    onSuccess: () => {
      setMemberForm({ fullName: '', email: '', password: '', role: 'SITE_SUPERVISOR' });
      qc.invalidateQueries({ queryKey: ['org-members'] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Organization Settings & Telegram</h1>
        <p className="text-sm text-slate-500">Configure currency, timezone, invoice defaults, team roles & Telegram pairing</p>
      </div>

      {/* Telegram Pairing Card */}
      <Card className="p-5 space-y-3 border-teal-200">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Send className="h-4 w-4 text-teal-700" /> Link Telegram Account
            </h3>
            <p className="text-xs text-slate-500">
              Generate a single-use 8-character pairing code (valid 10 mins) and send <code>/link CODE</code> to the Zoltree SiteBooks Bot.
            </p>
          </div>
          <Button onClick={() => pairMut.mutate()} disabled={pairMut.isPending}>
            Generate Pairing Code
          </Button>
        </div>

        {pairing && (
          <div className="rounded-xl bg-zoltree-navy text-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs text-teal-300">Send this command to your Zoltree Telegram Bot:</div>
              <div className="text-xl font-mono font-bold tracking-widest mt-1">/link {pairing.code}</div>
            </div>
            <div className="text-xs opacity-75">Expires: {new Date(pairing.expiresAt).toLocaleTimeString()}</div>
          </div>
        )}

        {(me?.telegramLinks?.length ?? 0) > 0 && (
          <div className="text-xs text-emerald-700 font-semibold">
            ✓ Linked Telegram accounts: {me?.telegramLinks.map((t) => t.firstName || t.telegramUsername || 'User').join(', ')}
          </div>
        )}
      </Card>

      {isOwner && (
        <Card className="p-5 space-y-4">
          <h3 className="text-base font-bold text-slate-900">Company Financial & Invoice Settings</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateOrgMut.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
          >
            <Input label="Company Name" value={orgForm.name} onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })} />
            <Input label="GSTIN" value={orgForm.gstin} onChange={(e) => setOrgForm({ ...orgForm, gstin: e.target.value })} />
            <Select label="Currency" value={orgForm.currency} onChange={(e) => setOrgForm({ ...orgForm, currency: e.target.value })}>
              <option value="INR">INR (₹)</option>
              <option value="USD">USD ($)</option>
              <option value="AED">AED</option>
            </Select>
            <Select label="Timezone" value={orgForm.timezone} onChange={(e) => setOrgForm({ ...orgForm, timezone: e.target.value })}>
              <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
              <option value="Asia/Dubai">Asia/Dubai (GST)</option>
              <option value="UTC">UTC</option>
            </Select>
            <Input label="Invoice Prefix" value={orgForm.invoicePrefix} onChange={(e) => setOrgForm({ ...orgForm, invoicePrefix: e.target.value })} />
            <Input label="Bank Name" value={orgForm.bankName} onChange={(e) => setOrgForm({ ...orgForm, bankName: e.target.value })} />
            <Input label="Bank IFSC" value={orgForm.bankIfsc} onChange={(e) => setOrgForm({ ...orgForm, bankIfsc: e.target.value })} />
            <div className="flex items-end">
              <Button type="submit" disabled={updateOrgMut.isPending}>
                Save Settings
              </Button>
            </div>
          </form>
        </Card>
      )}

      {isOwner && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Team Members & Roles</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addMemberMut.mutate();
              }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-3"
            >
              <Input label="Full Name" required value={memberForm.fullName} onChange={(e) => setMemberForm({ ...memberForm, fullName: e.target.value })} />
              <Input label="Email" type="email" required value={memberForm.email} onChange={(e) => setMemberForm({ ...memberForm, email: e.target.value })} />
              <Input label="Temp Password" type="password" required minLength={8} value={memberForm.password} onChange={(e) => setMemberForm({ ...memberForm, password: e.target.value })} />
              <Select label="Role" value={memberForm.role} onChange={(e) => setMemberForm({ ...memberForm, role: e.target.value })}>
                <option value="PROJECT_MANAGER">Project Manager</option>
                <option value="SITE_SUPERVISOR">Site Supervisor</option>
                <option value="ACCOUNTANT">Accountant</option>
                <option value="CLIENT">Client User</option>
              </Select>
              <Button type="submit" className="sm:col-span-2">Add Team Member</Button>
            </form>
            <div className="space-y-2 pt-2 border-t border-slate-100 text-sm">
              {membersData?.members.map((m) => (
                <div key={m.id} className="flex justify-between py-1.5">
                  <span>{m.user.fullName} ({m.user.email})</span>
                  <Badge tone="info">{m.role}</Badge>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Custom Worker Categories</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addCatMut.mutate();
              }}
              className="flex gap-2 items-end"
            >
              <Input label="New Category Name" required placeholder="Bar Bender / Welder" value={catName} onChange={(e) => setCatName(e.target.value)} />
              <Button type="submit">Add</Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
