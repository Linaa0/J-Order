import { t } from '../lib/i18n';
import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { ClipboardList, Home, MapPin, ShoppingCart } from 'lucide-react';
import { Wordmark, useConfig } from '../lib/branding';
import { useCart } from '../lib/cart';
import { NotificationBell } from '../components/NotificationBell';
import { UserMenu } from '../components/UserMenu';
import { LanguagePicker } from '../components/LanguagePicker';
import { cx } from '../components/ui';

const LINKS = [
  { to: '/app', label: t('Home'), icon: Home, end: true },
  { to: '/app/shop', label: t('Order gas'), icon: ShoppingCart },
  { to: '/app/orders', label: t('My orders'), icon: ClipboardList },
  { to: '/app/addresses', label: t('Addresses'), icon: MapPin },
];

function CartPill() {
  const { count } = useCart();
  if (!count) return null;
  return (
    <Link to="/app/checkout" className="focus-ring relative inline-flex h-9 items-center gap-2 rounded-full bg-accent px-3.5 text-sm font-semibold text-white hover:brightness-95">
      <ShoppingCart className="size-4" /> <span className="hidden sm:inline">{t('Checkout')}</span>
      <span className="tabular grid min-w-5 place-items-center rounded-full bg-white px-1 text-xs font-bold text-accent">{count}</span>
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
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4">
          <Link to="/app" className="focus-ring rounded">
            <Wordmark />
          </Link>
          <nav className="ml-4 hidden items-center gap-1 md:flex" aria-label={t('Main')}>
            {LINKS.map((l) => (
              <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => cx('rounded-full px-3.5 py-2 text-sm font-semibold', isActive ? 'bg-brand text-white' : 'text-ink-600 hover:bg-ink-100 hover:text-ink-900')}>
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1.5">
            <CartPill />
            <LanguagePicker compact />
            <NotificationBell allHref="/app/notifications" />
            <UserMenu profileHref="/app/profile" />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-24 md:pb-10">
        <Outlet />
      </main>
      <footer className="hidden border-t border-ink-200 bg-white py-6 md:block">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-4 text-sm text-ink-500">
          <span className="font-semibold text-ink-700">{t('Clean Energy, Live Better')}</span>
          <span>
            {company.phone && (
              <a href={`tel:+${company.phone.replace(/\D/g, '')}`} className="font-semibold text-brand hover:underline">
                {company.phone}
              </a>
            )}
            {company.address && <span className="ml-4">{company.address}</span>}
          </span>
        </div>
      </footer>
      {/* Mobile tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-[1000] grid grid-cols-4 border-t border-ink-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden" aria-label={t('Main')}>
        {LINKS.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => cx('flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium', isActive ? 'text-brand' : 'text-ink-500')}>
            <l.icon className="size-5" />
            {l.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export function CustomerLayout() {
  return <Shell />;
}
