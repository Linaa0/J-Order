import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import {
  BarChart3,
  Bell,
  Boxes,
  ClipboardList,
  Cylinder,
  FileClock,
  Headset,
  Home,
  Menu,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  Store,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { Permission } from '@jgo/shared';
import { useAuth } from '../lib/auth';
import { Wordmark } from '../lib/branding';
import { NotificationBell } from '../components/NotificationBell';
import { UserMenu } from '../components/UserMenu';
import { LanguagePicker } from '../components/LanguagePicker';
import { cx } from '../components/ui';
import { t } from '../lib/i18n';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  perm: Permission[];
  end?: boolean;
  /** Which task count to show as a badge. */
  count?: (c: TaskCounts) => number;
}

export interface TaskCounts {
  sales: number;
  finance: number;
  /** Accepted orders not yet on a trip. */
  toPlan: number;
  /** Planned trips whose orders are all paid. */
  store: number;
  plannedTrips: number;
  onTheWay: number;
  problems: number;
  paymentsToCheck: number;
}

/** Orders waiting at each step; refreshed every 30 seconds and after every action. */
export function useTaskCounts() {
  return useQuery({ queryKey: ['task-counts'], queryFn: () => api.get<TaskCounts>('/admin/task-counts'), refetchInterval: 30_000 });
}

const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Daily work',
    items: [
      { to: '/admin', label: t('Home'), icon: Home, perm: [], end: true },
      { to: '/admin/sales', label: t('Sales desk'), icon: Headset, perm: ['orders.accept', 'orders.problems'], count: (c) => c.sales + c.toPlan + c.problems },
      { to: '/admin/finance', label: t('Finance'), icon: Receipt, perm: ['payments.verify'], count: (c) => c.finance },
      { to: '/admin/store', label: t('Store'), icon: Store, perm: ['store.handover'], count: (c) => c.store },
    ],
  },
  {
    section: 'Records',
    items: [
      { to: '/admin/orders', label: t('All orders'), icon: ClipboardList, perm: ['orders.view'] },
      { to: '/admin/customers', label: t('Customers'), icon: Users, perm: ['customers.view'] },
      { to: '/admin/payments', label: t('Payments'), icon: Wallet, perm: ['payments.view'] },
      { to: '/admin/products', label: t('Products'), icon: Cylinder, perm: ['products.manage'] },
      { to: '/admin/inventory', label: t('Stock'), icon: Boxes, perm: ['inventory.view'] },
    ],
  },
  {
    section: 'Management',
    items: [
      { to: '/admin/reports', label: t('Reports'), icon: BarChart3, perm: ['reports.view'] },
      { to: '/admin/notifications', label: t('Notifications'), icon: Bell, perm: [] },
      { to: '/admin/users', label: t('Users & roles'), icon: ShieldCheck, perm: ['users.manage'] },
      { to: '/admin/audit', label: t('Audit log'), icon: FileClock, perm: ['audit.view'] },
      { to: '/admin/settings', label: t('Settings'), icon: Settings, perm: ['settings.manage', 'branches.manage'] },
    ],
  },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { can } = useAuth();
  const counts = useTaskCounts().data;
  return (
    <nav className="scroll-thin flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label={t('Main')}>
      {NAV.map((s) => {
        const items = s.items.filter((i) => !i.perm.length || i.perm.some((p) => can(p)));
        if (!items.length) return null;
        return (
          <div key={s.section}>
            <p className="px-2.5 pb-1.5 text-[11.5px] font-semibold text-white/45">{t(s.section)}</p>
            <ul className="space-y-0.5">
              {items.map((i) => (
                <li key={i.to}>
                  <NavLink
                    to={i.to}
                    end={i.end}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cx(
                        'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] font-medium transition-colors',
                        isActive ? 'bg-white/12 text-white shadow-[inset_2px_0_0_var(--accent)]' : 'text-white/70 hover:bg-white/6 hover:text-white',
                      )
                    }
                  >
                    <i.icon className="size-[17px] shrink-0 opacity-90" />
                    <span className="flex-1">{i.label}</span>
                    {i.count && counts && i.count(counts) > 0 && (
                      <span className="tabular min-w-5 rounded-full bg-accent px-1.5 text-center text-[11px] leading-5 font-bold text-white">{i.count(counts)}</span>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

export function AdminLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [q, setQ] = useState('');
  const nav = useNavigate();
  const loc = useLocation();
  const { can } = useAuth();
  useEffect(() => {
    setMobileOpen(false);
  }, [loc.pathname]);
  const fullBleed = false;

  return (
    <div className="flex h-full">
      {/* Desktop sidebar */}
      <aside className="no-print hidden w-[248px] shrink-0 flex-col bg-brand-ink lg:flex">
        <div className="flex h-14 items-center px-5">
          <Wordmark light />
        </div>
        <Sidebar />
        <p className="px-5 py-3 text-[11px] text-white/35">{t('Staff console')}</p>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[1300] lg:hidden">
          <div className="absolute inset-0 bg-ink-900/50" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-[270px] flex-col bg-brand-ink shadow-pop">
            <div className="flex h-14 items-center justify-between px-4">
              <Wordmark light />
              <button aria-label={t('Close menu')} onClick={() => setMobileOpen(false)} className="grid size-8 place-items-center rounded-lg text-white/80 hover:bg-white/10">
                <X className="size-5" />
              </button>
            </div>
            <Sidebar onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-[1000] flex h-14 shrink-0 items-center gap-3 border-b border-ink-200 bg-white/95 px-3 backdrop-blur sm:px-5">
          <button aria-label={t('Open menu')} onClick={() => setMobileOpen(true)} className="grid size-9 place-items-center rounded-lg text-ink-600 hover:bg-ink-100 lg:hidden">
            <Menu className="size-5" />
          </button>
          {can('orders.view') && (
            <form
              className="relative hidden max-w-md flex-1 sm:block"
              onSubmit={(e) => {
                e.preventDefault();
                if (q.trim()) nav(`/admin/orders?q=${encodeURIComponent(q.trim())}`);
              }}
            >
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t('Search order number, customer, phone or TIN…')}
                aria-label={t('Search orders')}
                className="h-9 w-full rounded-lg border border-transparent bg-ink-100 pr-3 pl-9 text-sm placeholder:text-ink-400 focus:border-brand focus:bg-white focus:ring-2 focus:ring-brand/20 focus:outline-none"
              />
            </form>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <LanguagePicker compact />
            <NotificationBell allHref="/admin/notifications" />
            <UserMenu />
          </div>
        </header>
        <main className={cx('min-w-0 flex-1 overflow-y-auto', !fullBleed && 'px-3 py-5 sm:px-6 lg:px-8')}>
          <div className={cx(!fullBleed && 'print-full mx-auto max-w-[1440px]')}>
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
