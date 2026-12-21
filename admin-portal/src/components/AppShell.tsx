import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  ClipboardList,
  MapPin,
  Building2,
  Briefcase,
  CheckCheck,
  Sparkles,
  Users,
  FileBarChart2,
  Bell,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { apiFetch } from '../services/api';
import { NotificationsData } from '../types';
import { cn } from '../utils/format';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  badgeKey?: 'notifications';
}

const NAV_GROUPS: Array<{ heading: string; items: NavItem[] }> = [
  {
    heading: 'Operations',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/complaints', label: 'Complaints', icon: ClipboardList },
      { to: '/map', label: 'Campus Map', icon: MapPin },
      { to: '/locations', label: 'Locations & QR', icon: Building2 },
      { to: '/departments', label: 'Departments', icon: Briefcase },
    ],
  },
  {
    heading: 'AI & Intelligence',
    items: [
      { to: '/feedback', label: 'Feedback & Review', icon: CheckCheck },
      { to: '/ai-analytics', label: 'AI Analytics', icon: Sparkles },
    ],
  },
  {
    heading: 'Administration',
    items: [
      { to: '/users', label: 'Users', icon: Users },
      { to: '/reports', label: 'Reports & Export', icon: FileBarChart2 },
      { to: '/notifications', label: 'Alerts & Settings', icon: Bell, badgeKey: 'notifications' },
    ],
  },
];

const ROUTE_TITLES: Record<string, { title: string; subtitle: string }> = {
  '/': { title: 'Dashboard', subtitle: 'Live campus complaint operations & SLA overview' },
  '/complaints': { title: 'Complaint Management', subtitle: 'Search, triage, route, resolve & audit campus issues' },
  '/map': { title: 'Campus Map', subtitle: 'Geolocated issues, severity markers & hotspot density' },
  '/locations': { title: 'Campus Locations & QR', subtitle: 'Blocks, floors, rooms, boundaries & QR codes' },
  '/departments': { title: 'Department Management', subtitle: 'Workload, SLA compliance & resolution performance' },
  '/feedback': { title: 'Feedback & Verification', subtitle: 'Human-in-the-loop review of AI predictions & edits' },
  '/ai-analytics': { title: 'AI Analytics', subtitle: 'Verified classification accuracy, latency & satisfaction' },
  '/users': { title: 'User Management', subtitle: 'Registered accounts, status & complaint history' },
  '/reports': { title: 'Reports & Exports', subtitle: 'Generate complaint, department & AI performance reports' },
  '/notifications': { title: 'Notifications & Settings', subtitle: 'Operational alerts & administrative SLA configuration' },
};

export function AppShell() {
  const { user, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [alertCount, setAlertCount] = useState(0);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let mounted = true;
    const loadCount = async () => {
      try {
        const res = await apiFetch<NotificationsData>('/admin/portal/notifications');
        if (mounted) setAlertCount(res.counts.total);
      } catch {
        // silent badge refresh failure
      }
    };
    loadCount();
    const id = window.setInterval(loadCount, 60000);
    return () => {
      mounted = false;
      window.clearInterval(id);
    };
  }, [location.pathname]);

  const meta = ROUTE_TITLES[location.pathname] || {
    title: 'SnapIT Admin',
    subtitle: 'Campus Operations & Analytics',
  };

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex flex-col h-full">
      {/* Brand header */}
      <div
        className={cn(
          'flex items-center justify-between h-16 px-4 border-b border-slate-200/80 dark:border-slate-800/80 shrink-0',
          collapsed && !isMobile && 'justify-center px-2'
        )}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative w-9 h-9 rounded-xl bg-gradient-to-br from-brand-700 via-brand-600 to-sky-500 flex items-center justify-center shadow-glow shrink-0">
            <ShieldCheck className="w-5 h-5 text-white" />
          </div>
          {(!collapsed || isMobile) && (
            <div className="min-w-0">
              <p className="text-sm font-bold tracking-tight text-slate-900 dark:text-white font-display leading-none">
                SnapIT Admin
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-none truncate">
                Campus Operations
              </p>
            </div>
          )}
        </div>
        {isMobile && (
          <button
            onClick={() => setMobileOpen(false)}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.heading}>
            {(!collapsed || isMobile) && (
              <p className="px-3 mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500">
                {group.heading}
              </p>
            )}
            <div className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                const badge = item.badgeKey === 'notifications' && alertCount > 0 ? alertCount : 0;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    title={collapsed && !isMobile ? item.label : undefined}
                    className={({ isActive }) =>
                      cn(
                        'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200',
                        collapsed && !isMobile && 'justify-center px-2',
                        isActive
                          ? 'bg-gradient-to-r from-brand-700 to-brand-600 text-white shadow-glow'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
                      )
                    }
                  >
                    <Icon className="w-[18px] h-[18px] shrink-0" />
                    {(!collapsed || isMobile) && (
                      <span className="truncate flex-1">{item.label}</span>
                    )}
                    {badge > 0 && (!collapsed || isMobile) && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-500 text-white tabular-nums">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                    {badge > 0 && collapsed && !isMobile && (
                      <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500" />
                    )}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom admin profile & collapse toggle */}
      <div className="border-t border-slate-200/80 dark:border-slate-800/80 p-3 space-y-2 shrink-0">
        {(!collapsed || isMobile) && user && (
          <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/60 dark:border-slate-800">
            <div className="w-8 h-8 rounded-lg bg-brand-100 dark:bg-brand-900/60 text-brand-700 dark:text-brand-300 flex items-center justify-center text-xs font-bold shrink-0">
              {(user.name || 'A').charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{user.name}</p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{user.email}</p>
            </div>
          </div>
        )}

        <div className={cn('flex items-center gap-1.5', collapsed && !isMobile && 'flex-col')}>
          <button
            onClick={() => navigate('/notifications')}
            title="Settings"
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors',
              collapsed && !isMobile ? 'w-full' : 'flex-1'
            )}
          >
            <Settings className="w-4 h-4" />
            {(!collapsed || isMobile) && <span>Settings</span>}
          </button>
          <button
            onClick={signOut}
            title="Sign out"
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors',
              collapsed && !isMobile ? 'w-full' : 'flex-1'
            )}
          >
            <LogOut className="w-4 h-4" />
            {(!collapsed || isMobile) && <span>Sign out</span>}
          </button>
        </div>

        {!isMobile && (
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="w-full flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <>
                <PanelLeftClose className="w-4 h-4" />
                <span>Collapse sidebar</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-surface-light dark:bg-surface-dark">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'no-print hidden lg:flex flex-col sticky top-0 h-screen border-r border-slate-200/80 dark:border-slate-800 bg-white dark:bg-surface-darkCard transition-all duration-300 ease-out shrink-0',
          collapsed ? 'w-[76px]' : 'w-[264px]'
        )}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="no-print fixed inset-0 z-50 lg:hidden bg-slate-950/60 backdrop-blur-sm"
          onClick={() => setMobileOpen(false)}
        >
          <aside
            className="w-[272px] max-w-[85vw] h-full bg-white dark:bg-surface-darkCard border-r border-slate-200 dark:border-slate-800 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar */}
        <header className="no-print sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-surface-darkCard/85 backdrop-blur-xl flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-tight truncate">
                {meta.title}
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400 truncate">
                {meta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => navigate('/notifications')}
              className="relative p-2.5 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 hover:border-brand-300 dark:hover:border-brand-700 hover:text-brand-600 dark:hover:text-sky-400 transition-all"
              aria-label="View alerts"
            >
              <Bell className="w-4 h-4" />
              {alertCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center shadow-sm">
                  {alertCount > 99 ? '99+' : alertCount}
                </span>
              )}
            </button>

            <button
              onClick={toggleTheme}
              className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 hover:border-brand-300 dark:hover:border-brand-700 hover:text-brand-600 dark:hover:text-amber-300 transition-all"
              aria-label="Toggle color theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Page body */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1600px] w-full mx-auto animate-page-in">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
