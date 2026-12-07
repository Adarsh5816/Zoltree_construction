import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, API_BASE, fmtMoney } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Badge, Button, Card, EmptyState, LoadingSpinner } from '../../components/ui/primitives';

export function InvoicesPage() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const currency = me?.context.currency ?? 'INR';

  const { data, isLoading } = useQuery<{
    invoices: Array<{
      id: string;
      invoiceNumber: string;
      status: string;
      billingPeriodStart: string;
      billingPeriodEnd: string;
      totalAmountMinor: string;
      balanceDueMinor: string;
      project: { name: string; referenceNo: string };
    }>;
  }>({
    queryKey: ['invoices'],
    queryFn: () => api.get('/invoices'),
  });

  if (isLoading) return <LoadingSpinner label="Loading invoices..." />;
  const invoices = data?.invoices ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Customer Invoices</h1>
        <p className="text-sm text-slate-500">Generate invoices from unbilled project expenses inside any Project → Invoices tab</p>
      </div>

      {invoices.length === 0 ? (
        <EmptyState
          title="No invoices yet"
          description="Open a project and go to the Invoices tab to generate your first draft invoice."
        />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-600">
                <th className="p-3.5">Invoice #</th>
                <th className="p-3.5">Project</th>
                <th className="p-3.5">Period</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5 text-right">Total</th>
                <th className="p-3.5 text-right">Balance Due</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id} className="border-b border-slate-100">
                  <td className="p-3.5 font-mono font-bold">{i.invoiceNumber}</td>
                  <td className="p-3.5">{i.project.name}</td>
                  <td className="p-3.5 text-xs">{i.billingPeriodStart.slice(0, 10)} – {i.billingPeriodEnd.slice(0, 10)}</td>
                  <td className="p-3.5"><Badge tone={i.status === 'PAID' ? 'success' : 'info'}>{i.status}</Badge></td>
                  <td className="p-3.5 text-right tabular-nums font-semibold">{fmtMoney(i.totalAmountMinor, currency)}</td>
                  <td className="p-3.5 text-right tabular-nums">{fmtMoney(i.balanceDueMinor, currency)}</td>
                  <td className="p-3.5 text-right space-x-2">
                    {i.status === 'DRAFT' && me?.context.orgRole !== 'CLIENT' && (
                      <Button
                        size="sm"
                        onClick={async () => {
                          await api.post(`/invoices/${i.id}/issue`);
                          qc.invalidateQueries({ queryKey: ['invoices'] });
                        }}
                      >
                        Issue
                      </Button>
                    )}
                    <a
                      href={`${API_BASE}/invoices/${i.id}/pdf`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-semibold text-teal-700 hover:underline"
                    >
                      PDF
                    </a>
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
