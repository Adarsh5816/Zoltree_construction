import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getOrgDateString } from '@zoltree/shared';
import { api, fmtMoney } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Card, Input, LoadingSpinner, Select } from '../../components/ui/primitives';

export function PurchasesVendorsPage() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const currency = me?.context.currency ?? 'INR';
  const today = getOrgDateString(new Date(), me?.context.timezone ?? 'Asia/Kolkata');

  const [vendorName, setVendorName] = useState('');
  const [vendorPhone, setVendorPhone] = useState('');
  const [payVendorId, setPayVendorId] = useState('');
  const [payAmount, setPayAmount] = useState('');

  const { data, isLoading } = useQuery<{
    vendors: Array<{
      id: string;
      name: string;
      phone?: string;
      totalBilledMinor: string;
      totalPaidMinor: string;
      outstandingPayableMinor: string;
    }>;
  }>({
    queryKey: ['vendors'],
    queryFn: () => api.get('/vendors'),
  });

  const addVendorMut = useMutation({
    mutationFn: () => api.post('/vendors', { name: vendorName, phone: vendorPhone }),
    onSuccess: () => {
      setVendorName('');
      setVendorPhone('');
      qc.invalidateQueries({ queryKey: ['vendors'] });
    },
  });

  const payVendorMut = useMutation({
    mutationFn: () =>
      api.post('/vendor-payments', {
        vendorId: payVendorId || data?.vendors[0]?.id,
        paymentDate: today,
        amountMajor: payAmount,
        paymentMethod: 'BANK_TRANSFER',
      }),
    onSuccess: () => {
      setPayAmount('');
      qc.invalidateQueries({ queryKey: ['vendors'] });
    },
  });

  if (isLoading) return <LoadingSpinner label="Loading vendors..." />;
  const vendors = data?.vendors ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Vendors & Purchase Payables</h1>
        <p className="text-sm text-slate-500">Manage suppliers and settle unpaid bills without duplicating expenses</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 space-y-3">
          <h3 className="font-bold text-slate-900">Add Supplier / Vendor</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              addVendorMut.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
          >
            <Input label="Vendor Name" required value={vendorName} onChange={(e) => setVendorName(e.target.value)} />
            <Input label="Phone" value={vendorPhone} onChange={(e) => setVendorPhone(e.target.value)} />
            <Button type="submit">Add Vendor</Button>
          </form>
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="font-bold text-slate-900">Record Vendor Settlement</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              payVendorMut.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
          >
            <Select
              label="Vendor"
              value={payVendorId || vendors[0]?.id || ''}
              onChange={(e) => setPayVendorId(e.target.value)}
            >
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} (Due {fmtMoney(v.outstandingPayableMinor, currency)})
                </option>
              ))}
            </Select>
            <Input
              label="Payment Amount"
              type="number"
              step="0.01"
              required
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
            />
            <Button type="submit" disabled={payVendorMut.isPending || vendors.length === 0}>
              Settle Bills
            </Button>
          </form>
        </Card>
      </div>

      <Card className="p-5">
        <h3 className="font-bold text-slate-900 mb-3">Vendor Balances</h3>
        <div className="space-y-2 text-sm">
          {vendors.map((v) => (
            <div key={v.id} className="flex flex-wrap items-center justify-between py-2.5 border-b border-slate-100">
              <div>
                <strong>{v.name}</strong> {v.phone && <span className="text-xs text-slate-500">({v.phone})</span>}
              </div>
              <div className="flex items-center gap-4 tabular-nums">
                <span>Billed: {fmtMoney(v.totalBilledMinor, currency)}</span>
                <span>Paid: {fmtMoney(v.totalPaidMinor, currency)}</span>
                <Badge tone={BigInt(v.outstandingPayableMinor) > 0n ? 'warning' : 'success'}>
                  Due: {fmtMoney(v.outstandingPayableMinor, currency)}
                </Badge>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
