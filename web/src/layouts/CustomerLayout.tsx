import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { ClipboardList, Home, MapPin, ShoppingCart } from 'lucide-react';
import { Wordmark, useConfig } from '../lib/branding';
import { CartProvider, useCart } from '../lib/cart';
import { NotificationBell } from '../components/NotificationBell';
import { UserMenu } from '../components/UserMenu';
import { cx } from '../components/ui';
import { LanguageSwitcher } from '../components/Language';
import { t } from '../i18n';

const LINKS = [
  { to: '/app', key: 'nav.home', icon: Home, end: true },
  { to: '/app/shop', key: 'nav.orderGas', icon: ShoppingCart },
  { to: '/app/orders', key: 'nav.myOrders', icon: ClipboardList },
  { to: '/app/addresses', key: 'nav.addresses', icon: MapPin },
];

function CartPill() {
  const { count } = useCart();
  if (!count) return null;
  return (
    <Link to="/app/checkout" className="focus-ring relative hidden items-center gap-2 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white sm:inline-flex">
      <ShoppingCart className="size-4" /> {t('nav.checkout')} · {count}
    </Link>
  );
}

function Shell() {
  const loc = useLocation();
  const { company } = useConfig();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [loc.pathname]);
  return (
    <div className="flex min-h-full flex-col bg-ink-50">
      <header className="sticky top-0 z-[1000] border-b border-ink-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <Link to="/app" className="focus-ring rounded">
            <Wordmark />
          </Link>
          <nav className="ml-4 hidden items-center gap-1 md:flex" aria-label={t('nav.main')}>
            {LINKS.map((l) => (
              <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => cx('rounded-lg px-3 py-1.5 text-sm font-medium', isActive ? 'bg-brand/8 text-brand' : 'text-ink-600 hover:bg-ink-100 hover:text-ink-900')}>
                {t(l.key)}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1.5">
            <LanguageSwitcher />
            <CartPill />
            <NotificationBell allHref="/app/notifications" />
            <UserMenu profileHref="/app/profile" />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-24 md:pb-10">
        <Outlet />
      </main>
      <footer className="hidden border-t border-ink-200 bg-white py-5 text-center text-xs text-ink-500 md:block">
        {company.name}
        {company.phone && ` · ${company.phone}`}
        {company.email && ` · ${company.email}`}
        {company.supportHours && ` · ${company.supportHours}`}
      </footer>
      {/* Mobile tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-[1000] grid grid-cols-4 border-t border-ink-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden" aria-label={t('nav.main')}>
        {LINKS.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => cx('flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium', isActive ? 'text-brand' : 'text-ink-500')}>
            <l.icon className="size-5" />
            {t(l.key)}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export function CustomerLayout() {
  return (
    <CartProvider>
      <Shell />
    </CartProvider>
  );
}
