import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Card, LoadingSpinner, Select } from '../../components/ui/primitives';
import { AttendanceRunner } from './AttendanceRunner';

export function QuickAttendancePage() {
  const { data, isLoading } = useQuery<{ projects: Array<{ id: string; name: string; referenceNo: string }> }>({
    queryKey: ['projects', 'ACTIVE'],
    queryFn: () => api.get('/projects?status=ACTIVE'),
  });
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');

  if (isLoading) return <LoadingSpinner label="Loading sites..." />;
  const projects = data?.projects ?? [];
  const activeId = selectedProjectId || projects[0]?.id || '';

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Daily Labour Attendance</h1>
        <p className="text-sm text-slate-500">Select a construction site and mark multi-select attendance</p>
      </div>

      {projects.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No active projects available.</Card>
      ) : (
        <>
          <Card className="p-4 max-w-md">
            <Select
              label="Active Project / Site"
              value={activeId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.referenceNo})
                </option>
              ))}
            </Select>
          </Card>
          {activeId && <AttendanceRunner projectId={activeId} />}
        </>
      )}
    </div>
  );
}
