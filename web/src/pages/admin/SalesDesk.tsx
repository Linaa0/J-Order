import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, MapPin, Phone, TriangleAlert, Truck } from 'lucide-react';
import { DELIVERY_AREA_LABELS, formatMoney, formatWeight, PROBLEM_CATEGORY_LABELS } from '@jgo/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate, fmtDateTime, fmtRelative, fmtWindow } from '../../lib/format';
import { useTaskCounts } from '../../layouts/AdminLayout';
import { AcceptPanel, CancelOrderButton, ConfirmReceivedButton, ReportProblemModal, ResolveProblemForm } from '../../components/orderActions';
import { DeliveryWayBadge, PaymentStatusBadge } from '../../components/status';
import { TripPlanner } from './TripPlanner';
import { Badge, Button, Card, cx, EmptyState, ErrorState, LoadingBlock, PageHeader, Tabs } from '../../components/ui';
import { t, tn } from '../../lib/i18n';

type Tab = 'new' | 'trips' | 'problems' | 'road';

function Items({ items }: { items: any[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((i, n) => (
        <li key={n} className="rounded-md bg-ink-100 px-2 py-0.5 text-[13px] text-ink-700">
          <b className="tabular font-semibold text-ink-900">{i.quantity}×</b> {i.name}
        </li>
      ))}
    </ul>
  );
}

function OrderHead({ o }: { o: any }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <p className="text-[15px] font-bold text-ink-900">{o.customerName}</p>
        <p className="text-[13px] text-ink-500">
          <Link to={`/admin/orders/${o.id}`} className="font-medium text-brand hover:underline">
            {o.orderNumber}
          </Link>{' '}· {t('placed {when}', { when: fmtRelative(o.createdAt) })}
          {o.customerPhone && (
            <>
              {' '}
              ·{' '}
              <a href={`tel:${o.customerPhone}`} className="inline-flex items-center gap-1 hover:text-brand">
                <Phone className="size-3" />
                {o.customerPhone}
              </a>
            </>
          )}
        </p>
      </div>
      <div className="text-right">
        <p className="tabular text-lg font-extrabold tracking-tight text-ink-900">{formatWeight(o.totalWeightKg)}</p>
        <p className="tabular text-xs text-ink-500">{formatMoney(o.total)}</p>
      </div>
    </div>
  );
}

function Address({ o }: { o: any }) {
  return (
    <p className="flex items-start gap-1.5 text-[13px] text-ink-600">
      <MapPin className="mt-0.5 size-3.5 shrink-0 text-ink-400" />
      <span>
        {o.deliveryAddressLine}
        {o.deliveryDistrict && `, ${o.deliveryDistrict}`} · <b className="font-semibold text-ink-800">{t(DELIVERY_AREA_LABELS[o.deliveryArea as 'KIGALI'])}</b> ·{' '}
        {o.preferredDate ? t('wanted on {date}', { date: fmtDate(o.preferredDate) }) : t('wanted as soon as possible')} {o.preferredWindowStart && `(${fmtWindow(o.preferredWindowStart, o.preferredWindowEnd)})`}
      </span>
    </p>
  );
}

function NewOrders({ focus }: { focus: number | null }) {
  const q = useQuery({ queryKey: ['orders', 'sales-new'], queryFn: () => api.get('/admin/orders?status=NEW&sort=createdAt&dir=asc&pageSize=100') });
  useEffect(() => {
    if (focus && q.data) document.getElementById(`order-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focus, q.data]);
  if (q.isLoading) return <LoadingBlock rows={6} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const rows = q.data.rows;
  if (!rows.length)
    return (
      <Card>
        <EmptyState icon={CheckCircle2} title={t('All new orders are accepted')} description={t('When a customer places an order it appears here for you to choose how it is delivered.')} />
      </Card>
    );
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-500">{t('Choose where each order goes and how. Accepting holds the stock and asks Finance to confirm payment. Then put the order on a trip in “Plan trips”.')}</p>
      {rows.map((o: any) => (
        <Card key={o.id} id={`order-${o.id}`} className={cx('scroll-mt-24 p-4 sm:p-5', focus === o.id && 'ring-2 ring-brand/40')}>
          <OrderHead o={o} />
          <div className="mt-3 space-y-2">
            <Items items={o.items} />
            <Address o={o} />
            {o.deliveryInstructions && <p className="rounded-md bg-amber-50 px-2 py-1 text-[13px] text-amber-900">“{o.deliveryInstructions}”</p>}
            <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink-500">
              {t(o.paymentMethod)} <PaymentStatusBadge status={o.paymentStatus} />
            </p>
          </div>
          <div className="mt-4 border-t border-ink-100 pt-4">
            <AcceptPanel order={o} />
          </div>
          <div className="mt-2 flex justify-end">
            <CancelOrderButton order={o} size="sm" />
          </div>
        </Card>
      ))}
    </div>
  );
}

function ProblemOrders({ focus }: { focus: number | null }) {
  const q = useQuery({ queryKey: ['orders', 'sales-problems'], queryFn: () => api.get('/admin/orders?status=PROBLEM_REPORTED&sort=createdAt&dir=asc&pageSize=100') });
  if (q.isLoading) return <LoadingBlock rows={4} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const rows = q.data.rows;
  if (!rows.length)
    return (
      <Card>
        <EmptyState icon={CheckCircle2} title={t('No problems to follow up')} description={t('When a customer reports a problem with a delivery, it shows up here.')} />
      </Card>
    );
  return (
    <div className="space-y-3">
      {rows.map((o: any) => (
        <ProblemCard key={o.id} id={o.id} focus={focus === o.id} />
      ))}
    </div>
  );
}

function ProblemCard({ id, focus }: { id: number; focus: boolean }) {
  const q = useQuery({ queryKey: ['admin-order', String(id)], queryFn: () => api.get(`/admin/orders/${id}`) });
  if (!q.data) return <LoadingBlock rows={2} />;
  const o = q.data.order;
  const p = o.problems.filter((x: any) => !x.resolvedAt).at(-1);
  return (
    <Card className={cx('p-4 sm:p-5', focus && 'ring-2 ring-brand/40')}>
      <OrderHead o={{ ...o, customerName: o.customer.displayName, customerPhone: o.customer.phone }} />
      {p && (
        <div className="mt-3 rounded-xl border border-red-200 bg-red-50/60 p-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-red-800">
            <TriangleAlert className="size-4" />
            {t(PROBLEM_CATEGORY_LABELS[p.category as keyof typeof PROBLEM_CATEGORY_LABELS])}
            <span className="font-normal text-red-700/80">· {fmtDateTime(p.createdAt)}{` · ${p.reportedBy ? t('recorded by {name}', { name: p.reportedBy }) : t('by the customer')}`}</span>
          </p>
          <p className="mt-1 text-sm whitespace-pre-line text-red-950">{p.description}</p>
        </div>
      )}
      <div className="mt-3 space-y-2">
        <Items items={o.items.map((i: any) => ({ name: i.productName, quantity: i.quantity }))} />
        {o.handover && (
          <p className="flex items-center gap-1.5 text-[13px] text-ink-600">
            <Truck className="size-3.5 text-ink-400" />
            <DeliveryWayBadge way={o.handover.deliveryWay} /> {o.handover.driverName} ·{' '}
            <a href={`tel:${o.handover.driverPhone}`} className="text-brand">
              {o.handover.driverPhone}
            </a>{' '}· {t('handed over {when}', { when: fmtDateTime(o.handover.createdAt) })}
          </p>
        )}
      </div>
      <div className="mt-4 border-t border-ink-100 pt-4">
        <ResolveProblemForm order={o} />
      </div>
    </Card>
  );
}

function OnTheWay() {
  const q = useQuery({ queryKey: ['orders', 'sales-road'], queryFn: () => api.get('/admin/orders?status=ON_THE_WAY&sort=createdAt&dir=asc&pageSize=100') });
  const [reporting, setReporting] = useState<any>(null);
  const { can } = useAuth();
  if (q.isLoading) return <LoadingBlock rows={4} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const rows = q.data.rows;
  if (!rows.length)
    return (
      <Card>
        <EmptyState icon={Truck} title={t('Nothing on the road')} description={t('Orders appear here once the storekeeper hands them to a driver.')} />
      </Card>
    );
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-500">{t('Customers confirm receipt themselves. If one calls instead, record it here for them.')}</p>
      {rows.map((o: any) => (
        <Card key={o.id} className="p-4 sm:p-5">
          <OrderHead o={o} />
          {o.handover && (
            <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[13px] text-ink-600">
              <DeliveryWayBadge way={o.deliveryWay} /> {o.handover.driverName} ·{' '}
              <a href={`tel:${o.handover.driverPhone}`} className="text-brand">
                {o.handover.driverPhone}
              </a>
              {o.handover.vehiclePlate && ` · ${o.handover.vehiclePlate}`}{' '}· {t('left the store {when}', { when: fmtRelative(o.handover.createdAt) })}
            </p>
          )}
          {can('orders.confirm_delivery') && (
            <div className="mt-3 flex flex-wrap gap-2">
              <ConfirmReceivedButton order={o} size="sm" />
              <Button size="sm" variant="ghost" icon={TriangleAlert} className="text-red-600 hover:bg-red-50" onClick={() => setReporting(o)}>{t('Record a problem')}</Button>
            </div>
          )}
        </Card>
      ))}
      {reporting && <ReportProblemModal order={reporting} open onClose={() => setReporting(null)} asStaff />}
    </div>
  );
}

export default function SalesDesk() {
  const [params, setParams] = useSearchParams();
  const counts = useTaskCounts().data;
  const tab = (params.get('tab') as Tab) || 'new';
  const focus = params.get('order') ? Number(params.get('order')) : null;
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title={t('Sales desk')}
        subtitle={t('Accept new orders, plan which orders leave together, and follow up problems customers report.')}
        actions={
          <Link to="/admin/orders/new">
            <Button variant="secondary">{t('Order for a customer')}</Button>
          </Link>
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(item) => setParams({ tab: item })}
        tabs={[
          { value: 'new', label: t('New orders'), count: counts?.sales },
          { value: 'trips', label: t('Plan trips'), count: counts?.toPlan },
          { value: 'problems', label: t('Problems'), count: counts?.problems },
          { value: 'road', label: t('On the way'), count: counts?.onTheWay },
        ]}
      />
      {tab === 'new' ? <NewOrders focus={focus} /> : tab === 'trips' ? <TripPlanner /> : tab === 'problems' ? <ProblemOrders focus={focus} /> : <OnTheWay />}
      {counts && counts.problems > 0 && tab === 'new' && (
        <button onClick={() => setParams({ tab: 'problems' })} className="focus-ring mt-4 flex w-full items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-left text-sm font-semibold text-red-800">
          <TriangleAlert className="size-4" />
          {tn(counts.problems, '{n} problem waiting for you', '{n} problems waiting for you')}<Badge tone="red" className="ml-auto">{t('Open')}</Badge>
        </button>
      )}
    </div>
  );
}
