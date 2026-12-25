import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, ChevronRight, Headset, Receipt, Route, Store, Truck, TriangleAlert } from 'lucide-react';
import { findWay, formatMoney, formatWeight, type DeliveryWayCode } from '@jgo/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useConfig } from '../../lib/branding';
import { fmtRelative } from '../../lib/format';
import { useTaskCounts, type TaskCounts } from '../../layouts/AdminLayout';
import { DeliveryWayBadge } from '../../components/status';
import { LoadMeter } from '../../components/flow';
import { SetupChecklist } from '../../components/SetupChecklist';
import { Card, CardHeader, cx, EmptyState, LoadingBlock } from '../../components/ui';
import { t, tn } from '../../lib/i18n';

/** The company's flow as five connected stages with what is waiting at each. */
function FlowStrip({ counts }: { counts: TaskCounts | undefined }) {
  const stages = [
    { key: 'sales', label: t('Waiting for Sales'), n: counts?.sales, to: '/admin/sales', icon: Headset },
    { key: 'plan', label: t('To put on a trip'), n: counts?.toPlan, to: '/admin/sales?tab=trips', icon: Route },
    { key: 'finance', label: t('Waiting for Finance'), n: counts?.finance, to: '/admin/finance', icon: Receipt },
    { key: 'store', label: t('Trips ready to go'), n: counts?.store, to: '/admin/store', icon: Store },
    { key: 'road', label: t('On the way'), n: counts?.onTheWay, to: '/admin/orders?status=ON_THE_WAY', icon: Truck },
    { key: 'problems', label: t('Problems to follow up'), n: counts?.problems, to: '/admin/sales?tab=problems', icon: TriangleAlert },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
      {stages.map((s, i) => {
        const warn = s.key === 'problems' && (s.n ?? 0) > 0;
        return (
          <Link
            key={s.key}
            to={s.to}
            className={cx(
              'focus-ring group relative flex flex-col rounded-xl border bg-white p-4 transition hover:border-brand',
              warn ? 'border-red-200 bg-red-50/40' : 'border-ink-200',
            )}
          >
            <span className="flex items-center gap-2 text-[13px] font-semibold text-ink-600">
              <s.icon className={cx('size-4', warn ? 'text-red-600' : 'text-brand')} />
              {s.label}
            </span>
            <span className={cx('tabular mt-2 text-[32px] leading-none font-extrabold tracking-tight', warn ? 'text-red-700' : 'text-ink-900')}>{s.n ?? '–'}</span>
            {i < 4 && <ChevronRight className="absolute top-1/2 -right-[13px] z-10 hidden size-5 -translate-y-1/2 rounded-full bg-ink-50 text-ink-400 xl:block" />}
          </Link>
        );
      })}
    </div>
  );
}

function SalesTasks() {
  const q = useQuery({ queryKey: ['orders', 'NEW', 'home'], queryFn: () => api.get('/admin/orders?status=NEW&sort=createdAt&dir=asc&pageSize=5') });
  const rows = q.data?.rows ?? [];
  return (
    <Card>
      <CardHeader title={t('New orders to accept')} subtitle={t('Oldest first')} icon={Headset} actions={<Link to="/admin/sales" className="text-sm font-semibold text-brand hover:underline">{t('Open sales desk')}</Link>} />
      {q.isLoading ? (
        <div className="p-4"><LoadingBlock rows={3} /></div>
      ) : !rows.length ? (
        <EmptyState icon={CheckCircle2} title={t('No new orders')} description={t('New customer orders appear here as soon as they are placed.')} />
      ) : (
        <ul className="divide-y divide-ink-100">
          {rows.map((o: any) => (
            <li key={o.id}>
              <Link to={`/admin/sales?order=${o.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-ink-50">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{o.customerName}</p>
                  <p className="truncate text-xs text-ink-500">
                    {o.orderNumber} · {o.deliveryDistrict ?? o.deliveryAddressLine} · {formatWeight(o.totalWeightKg)} · {fmtRelative(o.createdAt)}
                  </p>
                </div>
                <ArrowRight className="size-4 text-ink-400" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function FinanceTasks() {
  const q = useQuery({ queryKey: ['finance-queue'], queryFn: () => api.get('/admin/payments/queue') });
  const rows = (q.data?.orders ?? []).slice(0, 5);
  return (
    <Card>
      <CardHeader title={t('Payments to confirm')} subtitle={t('Accepted orders waiting for payment')} icon={Receipt} actions={<Link to="/admin/finance" className="text-sm font-semibold text-brand hover:underline">{t('Open finance')}</Link>} />
      {q.isLoading ? (
        <div className="p-4"><LoadingBlock rows={3} /></div>
      ) : !rows.length ? (
        <EmptyState icon={CheckCircle2} title={t('Nothing waiting for payment')} />
      ) : (
        <ul className="divide-y divide-ink-100">
          {rows.map((o: any) => {
            const declared = o.payments.filter((p: any) => p.status === 'PENDING_VERIFICATION').length;
            return (
              <li key={o.id}>
                <Link to={`/admin/finance?order=${o.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-ink-50">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{o.customerName}</p>
                    <p className="truncate text-xs text-ink-500">
                      {o.orderNumber} · {t('{amount} to pay', { amount: formatMoney(o.outstanding) })}{declared ? ` · ${tn(declared, '{n} payment declared', '{n} payments declared')}` : ''}
                    </p>
                  </div>
                  <ArrowRight className="size-4 text-ink-400" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function StoreTasks() {
  const { deliveryWays } = useConfig();
  const q = useQuery({ queryKey: ['store-trips'], queryFn: () => api.get('/admin/store/trips') });
  const trips: any[] = q.data?.trips ?? [];
  return (
    <Card>
      <CardHeader title={t('Trips to hand over')} subtitle={t('Planned by Sales')} icon={Store} actions={<Link to="/admin/store" className="text-sm font-semibold text-brand hover:underline">{t('Open store')}</Link>} />
      {q.isLoading ? (
        <div className="p-4"><LoadingBlock rows={3} /></div>
      ) : !trips.length ? (
        <EmptyState icon={CheckCircle2} title={t('No trips planned')} />
      ) : (
        <ul className="divide-y divide-ink-100">
          {trips.map((item) => (
            <li key={item.id} className="px-4 py-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  {item.reference} <DeliveryWayBadge way={item.deliveryWay} />
                </span>
                <span className={cx('text-xs font-semibold', item.ready ? 'text-emerald-700' : 'text-amber-700')}>{item.ready ? t('Ready') : t('Waiting for payment')}</span>
              </div>
              <LoadMeter way={findWay(deliveryWays, item.deliveryWay as DeliveryWayCode)!} totalKg={Number(item.totalWeightKg)} compact />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function Home() {
  const { user, can } = useAuth();
  const counts = useTaskCounts().data;
  const hour = new Date().getHours();
  const greet = hour < 12 ? t('Good morning') : hour < 17 ? t('Good afternoon') : t('Good evening');
  const tasks = [can('orders.accept') && <SalesTasks key="s" />, can('payments.verify') && <FinanceTasks key="f" />, can('store.handover') && <StoreTasks key="st" />].filter(Boolean);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[26px] font-extrabold tracking-[-0.03em] text-ink-900">
          {greet}, {user?.fullName.split(' ')[0]}
        </h1>
        <p className="mt-1 text-ink-500">
          {t('{roleName} · Sales accepts and plans trips, Finance confirms payment, the Store hands trips to drivers, the customer confirms.', { roleName: t(user?.roleName ?? '') })}</p>
      </div>
      <FlowStrip counts={counts} />
      {can('settings.manage') && <SetupChecklist />}
      {tasks.length > 0 && <div className={cx('grid gap-5', tasks.length > 1 && 'xl:grid-cols-2', tasks.length > 2 && '2xl:grid-cols-3')}>{tasks}</div>}
    </div>
  );
}
