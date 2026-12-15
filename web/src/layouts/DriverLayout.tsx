import { useEffect, useState } from 'react';
import { Link, Outlet } from 'react-router';
import { CloudOff, RefreshCw } from 'lucide-react';
import { Wordmark } from '../lib/branding';
import { NotificationBell } from '../components/NotificationBell';
import { UserMenu } from '../components/UserMenu';
import { outbox, useOutbox } from '../lib/outbox';
import { LanguageSwitcher } from '../components/Language';
import { t } from '../i18n';

function SyncBanner() {
  const { pending, online, syncing } = useOutbox();
  if (online && !pending) return null;
  return (
    <div className={`flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-medium ${online ? 'bg-amber-100 text-amber-900' : 'bg-ink-800 text-white'}`} role="status">
      {online ? <RefreshCw className={`size-3.5 ${syncing ? 'animate-spin' : ''}`} /> : <CloudOff className="size-3.5" />}
      {online ? t('driver.syncing', { n: pending }) : pending ? t('driver.offlinePending', { n: pending }) : t('driver.offline')}
    </div>
  );
}

export function DriverLayout() {
  const [, setTick] = useState(0);
  useEffect(() => {
    outbox.start();
    const timer = setInterval(() => setTick((x) => x + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="flex min-h-full flex-col bg-ink-50">
      <header className="sticky top-0 z-[1000] bg-brand-ink pt-[env(safe-area-inset-top)] text-white">
        <div className="mx-auto flex h-14 max-w-xl items-center gap-3 px-4">
          <Link to="/driver" className="focus-ring rounded">
            <Wordmark light />
          </Link>
          <div className="ml-auto flex items-center gap-1">
            <LanguageSwitcher dark />
            <NotificationBell allHref="/driver/notifications" dark />
            <UserMenu dark />
          </div>
        </div>
        <SyncBanner />
      </header>
      <main className="mx-auto w-full max-w-xl flex-1 px-3 py-4 pb-[calc(env(safe-area-inset-bottom)+24px)]">
        <Outlet />
      </main>
    </div>
  );
}
