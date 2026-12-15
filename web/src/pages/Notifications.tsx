import { useState } from 'react';
import { useNavigate } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { api, qs } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import type { NotificationRow } from '../components/NotificationBell';
import { Button, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, Pagination, Segmented, cx } from '../components/ui';
import { t } from '../i18n';

const dot = { info: 'bg-sky-500', success: 'bg-emerald-500', warning: 'bg-amber-500', error: 'bg-red-500' };

export default function Notifications() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['notifications', filter, page],
    queryFn: () => api.get<{ rows: NotificationRow[]; unread: number }>(`/notifications${qs({ unread: filter === 'unread' ? 'true' : undefined, page, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });
  const readAll = useMutation({
    mutationFn: () => api.post('/notifications/read-all'),
    onSuccess: () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('notif') }),
  });
  const open = async (n: NotificationRow) => {
    if (!n.readAt) await api.post(`/notifications/${n.id}/read`).catch(() => undefined);
    qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('notif') });
    if (n.link) nav(n.link);
  };
  return (
    <div className="max-w-3xl">
      <PageHeader title={t('notifications.title')} subtitle={q.data ? t('notifications.unreadCount', { n: q.data.unread }) : undefined} actions={<Button variant="secondary" icon={CheckCheck} onClick={() => readAll.mutate()}>{t('notifications.markAllRead')}</Button>} />
      <div className="mb-3">
        <Segmented value={filter} onChange={(v) => { setFilter(v); setPage(1); }} options={[{ value: 'all', label: t('notifications.all') }, { value: 'unread', label: t('notifications.unread') }]} />
      </div>
      <Card>
        {q.isLoading ? (
          <LoadingBlock />
        ) : q.error ? (
          <ErrorState error={q.error} />
        ) : !q.data?.rows.length ? (
          <EmptyState icon={Bell} title={t('notifications.emptyTitle')} description={t('notifications.emptyBody')} />
        ) : (
          <ul className="divide-y divide-ink-100">
            {q.data.rows.map((n) => (
              <li key={n.id}>
                <button onClick={() => open(n)} className={cx('flex w-full gap-3 px-4 py-3.5 text-left hover:bg-ink-50', !n.readAt && 'bg-brand/[0.03]')}>
                  <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-ink-200' : dot[n.severity])} />
                  <span className="min-w-0 flex-1">
                    <span className={cx('block text-sm', !n.readAt ? 'font-semibold' : 'font-medium')}>{n.title}</span>
                    <span className="mt-0.5 block text-sm text-ink-600">{n.body}</span>
                    <span className="mt-1 block text-xs text-ink-400">{fmtDateTime(n.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {q.data && <Pagination page={page} pageSize={25} total={(page - 1) * 25 + q.data.rows.length + (q.data.rows.length === 25 ? 1 : 0)} onPage={setPage} />}
      </Card>
    </div>
  );
}
