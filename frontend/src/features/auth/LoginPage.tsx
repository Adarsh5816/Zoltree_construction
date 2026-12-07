import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Card, Input } from '../../components/ui/primitives';
import { ZoltreeLogo } from '../../components/brand/ZoltreeLogo';

export function LoginPage() {
  const { refreshMe } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.post('/auth/login', { email, password });
      await refreshMe();
      navigate('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-zoltree-navy flex flex-col justify-center items-center p-4">
      <div className="mb-6">
        <ZoltreeLogo />
      </div>
      <Card className="w-full max-w-md p-6 sm:p-8">
        <h1 className="text-xl font-bold text-slate-900">Sign in to SiteBooks</h1>
        <p className="text-sm text-slate-500 mt-1">
          Construction labour, attendance, wages & project accounting
        </p>

        {error && (
          <div className="mt-4 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <Input
            label="Work Email"
            type="email"
            required
            placeholder="owner@company.in"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Input
            label="Password"
            type="password"
            required
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? 'Signing in...' : 'Sign In'}
          </Button>
        </form>

        <div className="mt-5 pt-5 border-t border-slate-100 flex items-center justify-between text-sm">
          <span className="text-slate-500">New construction company?</span>
          <Link to="/register" className="font-semibold text-teal-700 hover:text-teal-800">
            Register Organization →
          </Link>
        </div>
      </Card>
    </div>
  );
}
