import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Card, Input, Select } from '../../components/ui/primitives';
import { ZoltreeLogo } from '../../components/brand/ZoltreeLogo';

export function RegisterCompanyPage() {
  const { refreshMe } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    companyName: '',
    ownerName: '',
    email: '',
    phone: '',
    password: '',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
  });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.post('/auth/register-company', form);
      await refreshMe();
      navigate('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-zoltree-navy flex flex-col justify-center items-center p-4 py-10">
      <div className="mb-6">
        <ZoltreeLogo />
      </div>
      <Card className="w-full max-w-lg p-6 sm:p-8">
        <h1 className="text-xl font-bold text-slate-900">Create Your Company Workspace</h1>
        <p className="text-sm text-slate-500 mt-1">
          Multi-tenant isolated SaaS workspace with 14-day trial
        </p>

        {error && (
          <div className="mt-4 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <Input
            label="Company / Contractor Name"
            required
            placeholder="Apex Builders Pvt Ltd"
            value={form.companyName}
            onChange={(e) => setForm({ ...form, companyName: e.target.value })}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Owner Full Name"
              required
              value={form.ownerName}
              onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
            />
            <Input
              label="Mobile Number"
              placeholder="+91 98450 00000"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <Input
            label="Email Address"
            type="email"
            required
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          <Input
            label="Password (min 8 chars)"
            type="password"
            required
            minLength={8}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Select
              label="Currency"
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value })}
            >
              <option value="INR">INR (₹)</option>
              <option value="USD">USD ($)</option>
              <option value="AED">AED</option>
              <option value="EUR">EUR (€)</option>
            </Select>
            <Select
              label="Company Timezone"
              value={form.timezone}
              onChange={(e) => setForm({ ...form, timezone: e.target.value })}
            >
              <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
              <option value="Asia/Dubai">Asia/Dubai (GST)</option>
              <option value="UTC">UTC</option>
            </Select>
          </div>
          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? 'Creating Workspace...' : 'Create Company Workspace'}
          </Button>
        </form>

        <div className="mt-5 pt-4 border-t border-slate-100 text-center text-sm">
          <Link to="/login" className="font-semibold text-teal-700 hover:underline">
            Already registered? Sign in
          </Link>
        </div>
      </Card>
    </div>
  );
}
