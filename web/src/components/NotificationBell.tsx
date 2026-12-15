import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { api } from '../lib/api';
import { fmtRelative } from '../lib/format';
import { cx, Spinner } from './ui';
import { t } from '../i18n';

export interface NotificationRow {
  id: number;
  title: string;
  body: string;
  link: string | null;
  severity: 'info' | 'success' | 'warning' | 'error';
  readAt: string | null;
  createdAt: string;
}

const dot = { info: 'bg-sky-500', success: 'bg-emerald-500', warning: 'bg-amber-500', error: 'bg-red-500' };

export function NotificationBell({ allHref, dark }: { allHref: string; dark?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const nav = useNavigate();
  const count = useQuery({ queryKey: ['notif-count'], queryFn: () => api.get<{ unread: number }>('/notifications/unread-count'), refetchInterval: 30_000 });
  const list = useQuery({ queryKey: ['notif-latest'], queryFn: () => api.get<{ rows: NotificationRow[] }>('/notifications?pageSize=8'), enabled: open });
  const readAll = useMutation({
    mutationFn: () => api.post('/notifications/read-all'),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notif-count'] });
      qc.invalidateQueries({ queryKey: ['notif-latest'] });
    },
  });
  useEffect(() => {
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  const unread = count.data?.unread ?? 0;

  const openItem = async (n: NotificationRow) => {
    if (!n.readAt) await api.post(`/notifications/${n.id}/read`).catch(() => undefined);
    qc.invalidateQueries({ queryKey: ['notif-count'] });
    setOpen(false);
    if (n.link) nav(n.link);
  };

  return (
    <div className="relative" ref={ref}>
      <button
        aria-label={unread ? t('notifications.ariaUnread', { n: unread }) : t('notifications.title')}
        onClick={() => setOpen((o) => !o)}
        className={cx('focus-ring relative grid size-9 place-items-center rounded-lg', dark ? 'text-white/80 hover:bg-white/10' : 'text-ink-600 hover:bg-ink-100')}
      >
        <Bell className="size-[18px]" />
        {unread > 0 && (
          <span className="tabular absolute top-1 right-1 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-semibold text-white">{unread > 99 ? '99+' : unread}</span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-[1200] mt-2 w-[min(92vw,380px)] overflow-hidden rounded-xl border border-ink-200 bg-white shadow-pop">
          <div className="flex items-center justify-between border-b border-ink-100 px-4 py-2.5">
            <p className="text-sm font-semibold">{t('notifications.title')}</p>
            <button className="focus-ring inline-flex items-center gap-1 rounded text-xs font-medium text-brand hover:underline" onClick={() => readAll.mutate()}>
              <CheckCheck className="size-3.5" /> {t('notifications.markAllRead')}
            </button>
          </div>
          <div className="scroll-thin max-h-[60vh] overflow-y-auto">
            {list.isLoading ? (
              <div className="grid place-items-center py-8">
                <Spinner />
              </div>
            ) : !list.data?.rows.length ? (
              <p className="px-4 py-8 text-center text-sm text-ink-500">{t('notifications.allCaughtUp')}</p>
            ) : (
              list.data.rows.map((n) => (
                <button key={n.id} onClick={() => openItem(n)} className={cx('flex w-full gap-3 border-b border-ink-100 px-4 py-3 text-left last:border-0 hover:bg-ink-50', !n.readAt && 'bg-brand/[0.03]')}>
                  <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-ink-200' : dot[n.severity])} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink-900">{n.title}</span>
                    <span className="mt-0.5 line-clamp-2 block text-xs text-ink-600">{n.body}</span>
                    <span className="mt-1 block text-[11px] text-ink-400">{fmtRelative(n.createdAt)}</span>
                  </span>
                </button>
              ))
            )}
          </div>
          <Link to={allHref} onClick={() => setOpen(false)} className="block border-t border-ink-100 px-4 py-2.5 text-center text-sm font-medium text-brand hover:bg-ink-50">
            {t('notifications.viewAll')}
          </Link>
        </div>
      )}
    </div>
  );
}
