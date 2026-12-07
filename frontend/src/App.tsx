import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './lib/auth';
import { AppLayout } from './components/brand/AppLayout';
import { LoadingSpinner } from './components/ui/primitives';
import { LoginPage } from './features/auth/LoginPage';
import { RegisterCompanyPage } from './features/auth/RegisterCompanyPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { ProjectsPage } from './features/projects/ProjectsPage';
import { ProjectDetailPage } from './features/projects/ProjectDetailPage';
import { QuickAttendancePage } from './features/attendance/QuickAttendancePage';
import { WorkersPage } from './features/workers/WorkersPage';
import { WorkerProfilePage } from './features/workers/WorkerProfilePage';
import { PaymentsPage } from './features/payments/PaymentsPage';
import { PurchasesVendorsPage } from './features/purchases/PurchasesVendorsPage';
import { InvoicesPage } from './features/invoices/InvoicesPage';
import { ReportsPage } from './features/reports/ReportsPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { AdminPage } from './features/admin/AdminPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
    },
  },
});

function ProtectedRoutes() {
  const { loading, me } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingSpinner label="Loading Zoltree SiteBooks..." />
      </div>
    );
  }
  if (!me) return <Navigate to="/login" replace />;

  const isClient = me.context.orgRole === 'CLIENT';
  return (
    <AppLayout>
      <Routes>
        <Route path="/" element={isClient ? <Navigate to="/projects" replace /> : <DashboardPage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:id" element={<ProjectDetailPage />} />
        <Route path="/attendance" element={<QuickAttendancePage />} />
        <Route path="/workers" element={<WorkersPage />} />
        <Route path="/workers/:id" element={<WorkerProfilePage />} />
        <Route path="/payments" element={<PaymentsPage />} />
        <Route path="/purchases" element={<PurchasesVendorsPage />} />
        <Route path="/invoices" element={<InvoicesPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppLayout>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterCompanyPage />} />
            <Route path="/*" element={<ProtectedRoutes />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
