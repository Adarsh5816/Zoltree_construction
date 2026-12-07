import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Badge, Button, Card, LoadingSpinner } from '../../components/ui/primitives';

export function AdminPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<{
    organizations: Array<{
      id: string;
      name: string;
      slug: string;
      status: string;
      currency: string;
      timezone: string;
      subscription?: { planCode: string; status: string };
      counts: { members: number; projects: number; workers: number };
    }>;
  }>({
    queryKey: ['admin', 'orgs'],
    queryFn: () => api.get('/admin/organizations'),
  });

  if (isLoading) return <LoadingSpinner label="Loading platform tenants..." />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Zoltree Platform Super-Admin</h1>
        <p className="text-sm text-slate-500">Manage tenant organizations and SaaS subscriptions</p>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-600">
              <th className="p-3.5">Organization</th>
              <th className="p-3.5">Status</th>
              <th className="p-3.5">Plan</th>
              <th className="p-3.5">Projects</th>
              <th className="p-3.5">Workers</th>
              <th className="p-3.5">Actions</th>
            </tr>
          </thead>
          <tbody>
            {data?.organizations.map((o) => (
              <tr key={o.id} className="border-b border-slate-100">
                <td className="p-3.5">
                  <div className="font-bold">{o.name}</div>
                  <div className="text-xs text-slate-500">{o.slug} ({o.currency}/{o.timezone})</div>
                </td>
                <td className="p-3.5"><Badge tone={o.status === 'ACTIVE' ? 'success' : 'danger'}>{o.status}</Badge></td>
                <td className="p-3.5">{o.subscription?.planCode} ({o.subscription?.status})</td>
                <td className="p-3.5">{o.counts.projects}</td>
                <td className="p-3.5">{o.counts.workers}</td>
                <td className="p-3.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await api.patch(`/admin/organizations/${o.id}/subscription`, {
                        orgStatus: o.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE',
                      });
                      qc.invalidateQueries({ queryKey: ['admin', 'orgs'] });
                    }}
                  >
                    {o.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
