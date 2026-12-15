import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import {
  BarChart3,
  Bell,
  Boxes,
  ClipboardList,
  Cylinder,
  FileClock,
  LayoutDashboard,
  Map,
  Menu,
  Route,
  Search,
  Settings,
  ShieldCheck,
  Truck,
  UserCog,
  Users,
  Wallet,
  Waypoints,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Permission } from '@jgo/shared';
import { useAuth } from '../lib/auth';
import { Wordmark } from '../lib/branding';
import { NotificationBell } from '../components/NotificationBell';
import { UserMenu } from '../components/UserMenu';
import { cx } from '../components/ui';
import { LanguageSwitcher } from '../components/Language';
import { t } from '../i18n';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  perm: Permission[];
  end?: boolean;
}

const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'admin.nav.secOperations',
    items: [
      { to: '/admin', label: 'admin.nav.overview', icon: LayoutDashboard, perm: ['reports.view'], end: true },
      { to: '/admin/orders', label: 'admin.nav.orders', icon: ClipboardList, perm: ['orders.view'] },
      { to: '/admin/dispatch', label: 'admin.nav.dispatchBoard', icon: Map, perm: ['dispatch.view'] },
      { to: '/admin/groups', label: 'admin.nav.groupedDeliveries', icon: Waypoints, perm: ['dispatch.view'] },
      { to: '/admin/deliveries', label: 'admin.nav.tripsRoutes', icon: Route, perm: ['dispatch.view'] },
    ],
  },
  {
    section: 'admin.nav.secResources',
    items: [
      { to: '/admin/fleet', label: 'admin.nav.fleet', icon: Truck, perm: ['fleet.view', 'dispatch.view'] },
      { to: '/admin/drivers', label: 'admin.nav.drivers', icon: UserCog, perm: ['drivers.view', 'dispatch.view'] },
      { to: '/admin/customers', label: 'admin.nav.customers', icon: Users, perm: ['customers.view'] },
      { to: '/admin/products', label: 'admin.nav.products', icon: Cylinder, perm: ['products.manage'] },
      { to: '/admin/inventory', label: 'admin.nav.inventory', icon: Boxes, perm: ['inventory.view'] },
      { to: '/admin/payments', label: 'admin.nav.payments', icon: Wallet, perm: ['payments.view'] },
    ],
  },
  {
    section: 'admin.nav.secInsights',
    items: [
      { to: '/admin/reports', label: 'admin.nav.reports', icon: BarChart3, perm: ['reports.view'] },
      { to: '/admin/notifications', label: 'admin.nav.notifications', icon: Bell, perm: [] },
      { to: '/admin/users', label: 'admin.nav.users', icon: ShieldCheck, perm: ['users.manage'] },
      { to: '/admin/audit', label: 'admin.nav.audit', icon: FileClock, perm: ['audit.view'] },
      { to: '/admin/settings', label: 'admin.nav.settings', icon: Settings, perm: ['settings.manage', 'branches.manage'] },
    ],
  },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { can } = useAuth();
  return (
    <nav className="scroll-thin flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label={t('nav.main')}>
      {NAV.map((s) => {
        const items = s.items.filter((i) => !i.perm.length || i.perm.some((p) => can(p)));
        if (!items.length) return null;
        return (
          <div key={s.section}>
            <p className="px-2.5 pb-1.5 text-[10.5px] font-semibold tracking-wider text-white/40 uppercase">{t(s.section)}</p>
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
                    {t(i.label)}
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
  const fullBleed = loc.pathname.startsWith('/admin/dispatch');

  return (
    <div className="flex h-full">
      {/* Desktop sidebar */}
      <aside className="no-print hidden w-[248px] shrink-0 flex-col bg-brand-ink lg:flex">
        <div className="flex h-14 items-center px-5">
          <Wordmark light />
        </div>
        <Sidebar />
        <p className="px-5 py-3 text-[11px] text-white/35">{t('admin.nav.staffConsole')}</p>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[1300] lg:hidden">
          <div className="absolute inset-0 bg-ink-900/50" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-[270px] flex-col bg-brand-ink shadow-pop">
            <div className="flex h-14 items-center justify-between px-4">
              <Wordmark light />
              <button aria-label={t('admin.nav.closeMenu')} onClick={() => setMobileOpen(false)} className="grid size-8 place-items-center rounded-lg text-white/80 hover:bg-white/10">
                <X className="size-5" />
              </button>
            </div>
            <Sidebar onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-[1000] flex h-14 shrink-0 items-center gap-3 border-b border-ink-200 bg-white/95 px-3 backdrop-blur sm:px-5">
          <button aria-label={t('admin.nav.openMenu')} onClick={() => setMobileOpen(true)} className="grid size-9 place-items-center rounded-lg text-ink-600 hover:bg-ink-100 lg:hidden">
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
                placeholder={t('admin.nav.searchPlaceholder')}
                aria-label={t('admin.nav.searchOrders')}
                className="h-9 w-full rounded-lg border border-transparent bg-ink-100 pr-3 pl-9 text-sm placeholder:text-ink-400 focus:border-brand focus:bg-white focus:ring-2 focus:ring-brand/20 focus:outline-none"
              />
            </form>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <LanguageSwitcher />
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
