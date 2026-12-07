import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  Building2,
  ClipboardCheck,
  FileSpreadsheet,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../lib/auth';
import { api } from '../../lib/api';
import { ZoltreeLogo } from './ZoltreeLogo';
import { cn } from '../ui/primitives';

export function AppLayout({ children }: { children: React.ReactNode }) {
  const { me, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const { data: notifData } = useQuery<{ unreadCount: number }>({
    queryKey: ['notifications', 'count'],
    queryFn: () => api.get('/notifications'),
    enabled: Boolean(me?.context?.organizationId),
  });

  const role = me?.context?.orgRole;
  const isClient = role === 'CLIENT';
  const isAdmin = me?.context?.isPlatformAdmin;

  const navItems = [
    ...(!isClient ? [{ to: '/', label: 'Dashboard', icon: LayoutDashboard }] : []),
    { to: '/projects', label: 'Projects & Sites', icon: FolderKanban },
    ...(!isClient ? [{ to: '/workers', label: 'Workers', icon: Users }] : []),
    ...(!isClient && role !== 'ACCOUNTANT'
      ? [{ to: '/attendance', label: 'Quick Attendance', icon: ClipboardCheck }]
      : []),
    ...(!isClient ? [{ to: '/payments', label: 'Worker Payments', icon: Wallet }] : []),
    ...(!isClient ? [{ to: '/purchases', label: 'Purchases & Vendors', icon: Receipt }] : []),
    { to: '/invoices', label: 'Invoices', icon: Building2 },
    ...(!isClient && role !== 'SITE_SUPERVISOR'
      ? [{ to: '/reports', label: 'Reports', icon: FileSpreadsheet }]
      : []),
    { to: '/settings', label: 'Settings & Telegram', icon: Settings },
    ...(isAdmin ? [{ to: '/admin', label: 'Super Admin', icon: ShieldCheck }] : []),
  ];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Navy Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-zoltree-navy text-white border-r border-slate-800 z-30">
        <div className="px-5 py-5 border-b border-white/10">
          <ZoltreeLogo />
          {me?.organization && (
            <div className="mt-3 rounded-xl bg-white/5 px-3 py-2 text-xs">
              <div className="font-semibold text-white truncate">{me.organization.name}</div>
              <div className="text-teal-300 text-[11px]">{role}</div>
            </div>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.to === '/'
                ? location.pathname === '/'
                : location.pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  'flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition',
                  active
                    ? 'zoltree-gradient text-white shadow-sm'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10">
          <div className="flex items-center justify-between text-xs text-slate-300 mb-3">
            <div className="truncate pr-2">
              <div className="font-semibold text-white truncate">{me?.context?.fullName}</div>
              <div className="truncate opacity-75">{me?.context?.email}</div>
            </div>
            <Link to="/settings" className="relative p-2 rounded-lg hover:bg-white/10">
              <Bell className="h-4 w-4" />
              {(notifData?.unreadCount ?? 0) > 0 && (
                <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-emerald-400" />
              )}
            </Link>
          </div>
          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-white/10 hover:bg-white/20 px-3 py-2 text-xs font-medium text-white transition"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Top Navy Bar */}
      <header className="lg:hidden sticky top-0 z-30 bg-zoltree-navy text-white px-4 h-14 flex items-center justify-between shadow-sm">
        <ZoltreeLogo compact />
        <div className="flex items-center gap-2">
          <Link to="/settings" className="relative p-2 rounded-lg hover:bg-white/10">
            <Bell className="h-5 w-5" />
            {(notifData?.unreadCount ?? 0) > 0 && (
              <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-emerald-400" />
            )}
          </Link>
          <button
            onClick={() => setMobileMenuOpen(true)}
            className="p-2 rounded-lg hover:bg-white/10"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-black/50 flex justify-end">
          <div className="w-72 bg-zoltree-navy text-white h-full flex flex-col p-4">
            <div className="flex items-center justify-between pb-4 border-b border-white/10">
              <ZoltreeLogo compact />
              <button onClick={() => setMobileMenuOpen(false)} className="p-2">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto py-4 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-medium text-slate-200 hover:bg-white/10"
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
            <button
              onClick={handleLogout}
              className="flex items-center justify-center gap-2 rounded-xl bg-white/10 px-4 py-3 text-sm font-medium"
            >
              <LogOut className="h-4 w-4" /> Sign Out
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 lg:pl-64 pb-20 lg:pb-8">
        <div className="max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">{children}</div>
      </main>

      {/* Mobile Bottom Navigation */}
      {!isClient && (
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 h-16 px-2 flex items-center justify-around shadow-lg">
          <Link to="/" className="flex flex-col items-center text-[11px] font-medium text-slate-600 min-w-[56px]">
            <LayoutDashboard className="h-5 w-5 mb-0.5" />
            Home
          </Link>
          <Link to="/projects" className="flex flex-col items-center text-[11px] font-medium text-slate-600 min-w-[56px]">
            <FolderKanban className="h-5 w-5 mb-0.5" />
            Projects
          </Link>
          <Link
            to="/attendance"
            className="flex flex-col items-center justify-center -mt-4 h-14 w-14 rounded-2xl zoltree-gradient text-white shadow-md text-[10px] font-bold"
          >
            <ClipboardCheck className="h-5 w-5" />
            Attend
          </Link>
          <Link to="/workers" className="flex flex-col items-center text-[11px] font-medium text-slate-600 min-w-[56px]">
            <Users className="h-5 w-5 mb-0.5" />
            Workers
          </Link>
          <button
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center text-[11px] font-medium text-slate-600 min-w-[56px]"
          >
            <Menu className="h-5 w-5 mb-0.5" />
            More
          </button>
        </nav>
      )}
    </div>
  );
}
