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

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  perm: Permission[];
  end?: boolean;
}

const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Operations',
    items: [
      { to: '/admin', label: 'Overview', icon: LayoutDashboard, perm: ['reports.view'], end: true },
      { to: '/admin/orders', label: 'Orders', icon: ClipboardList, perm: ['orders.view'] },
      { to: '/admin/dispatch', label: 'Dispatch board', icon: Map, perm: ['dispatch.view'] },
      { to: '/admin/groups', label: 'Grouped deliveries', icon: Waypoints, perm: ['dispatch.view'] },
      { to: '/admin/deliveries', label: 'Trips & routes', icon: Route, perm: ['dispatch.view'] },
    ],
  },
  {
    section: 'Resources',
    items: [
      { to: '/admin/fleet', label: 'Fleet', icon: Truck, perm: ['fleet.view', 'dispatch.view'] },
      { to: '/admin/drivers', label: 'Drivers', icon: UserCog, perm: ['drivers.view', 'dispatch.view'] },
      { to: '/admin/customers', label: 'Customers', icon: Users, perm: ['customers.view'] },
      { to: '/admin/products', label: 'Products', icon: Cylinder, perm: ['products.manage'] },
      { to: '/admin/inventory', label: 'Inventory', icon: Boxes, perm: ['inventory.view'] },
      { to: '/admin/payments', label: 'Payments', icon: Wallet, perm: ['payments.view'] },
    ],
  },
  {
    section: 'Insights & admin',
    items: [
      { to: '/admin/reports', label: 'Reports & analytics', icon: BarChart3, perm: ['reports.view'] },
      { to: '/admin/notifications', label: 'Notifications', icon: Bell, perm: [] },
      { to: '/admin/users', label: 'Users & roles', icon: ShieldCheck, perm: ['users.manage'] },
      { to: '/admin/audit', label: 'Audit log', icon: FileClock, perm: ['audit.view'] },
      { to: '/admin/settings', label: 'Settings', icon: Settings, perm: ['settings.manage', 'branches.manage'] },
    ],
  },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { can } = useAuth();
  return (
    <nav className="scroll-thin flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Main">
      {NAV.map((s) => {
        const items = s.items.filter((i) => !i.perm.length || i.perm.some((p) => can(p)));
        if (!items.length) return null;
        return (
          <div key={s.section}>
            <p className="px-2.5 pb-1.5 text-[10.5px] font-semibold tracking-wider text-white/40 uppercase">{s.section}</p>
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
                    {i.label}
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
        <p className="px-5 py-3 text-[11px] text-white/35">Staff console</p>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[1300] lg:hidden">
          <div className="absolute inset-0 bg-ink-900/50" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-[270px] flex-col bg-brand-ink shadow-pop">
            <div className="flex h-14 items-center justify-between px-4">
              <Wordmark light />
              <button aria-label="Close menu" onClick={() => setMobileOpen(false)} className="grid size-8 place-items-center rounded-lg text-white/80 hover:bg-white/10">
                <X className="size-5" />
              </button>
            </div>
            <Sidebar onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-[1000] flex h-14 shrink-0 items-center gap-3 border-b border-ink-200 bg-white/95 px-3 backdrop-blur sm:px-5">
          <button aria-label="Open menu" onClick={() => setMobileOpen(true)} className="grid size-9 place-items-center rounded-lg text-ink-600 hover:bg-ink-100 lg:hidden">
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
                placeholder="Search order no., customer, TIN, purchase code…"
                aria-label="Search orders"
                className="h-9 w-full rounded-lg border border-transparent bg-ink-100 pr-3 pl-9 text-sm placeholder:text-ink-400 focus:border-brand focus:bg-white focus:ring-2 focus:ring-brand/20 focus:outline-none"
              />
            </form>
          )}
          <div className="ml-auto flex items-center gap-1.5">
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
