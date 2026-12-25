import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, MapPin, Pencil, Phone, Send } from 'lucide-react';
import { findWay, formatWeight, type DeliveryWayCode } from '@jgo/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useConfig } from '../../lib/branding';
import { fmtDate, fmtDateTime, fmtRelative } from '../../lib/format';
import { useTaskCounts } from '../../layouts/AdminLayout';
import { LoadMeter, WayIcon } from '../../components/flow';
import { EditDriverModal, HandoverModal } from '../../components/orderActions';
import { Badge, Button, Card, cx, EmptyState, ErrorState, LoadingBlock, PageHeader, Pagination, Tabs } from '../../components/ui';
import { t, tn } from '../../lib/i18n';

function TripCard({ trip, drivers, canHand }: { trip: any; drivers: any[]; canHand: boolean }) {
  const { deliveryWays } = useConfig();
  const way = findWay(deliveryWays, trip.deliveryWay as DeliveryWayCode)!;
  const [open, setOpen] = useState(false);
  return (
    <Card className={cx('overflow-hidden', !trip.ready && 'opacity-90')}>
      <div className="border-b border-ink-100 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className={cx('grid size-10 place-items-center rounded-xl text-white', trip.ready ? 'bg-brand' : 'bg-ink-300')}>
              <WayIcon code={way.code} className="size-5" />
            </span>
            <div>
              <h2 className="flex flex-wrap items-center gap-2 text-[17px] font-bold text-ink-900">
                {trip.reference}
                <span className="text-sm font-semibold text-ink-500">{way.label}</span>
                {trip.specialCase && <Badge tone="amber">{t('Below minimum')}</Badge>}
              </h2>
              <p className="text-[13px] text-ink-500">
                {tn(trip.orders.length, '{n} order', '{n} orders')} · {t('planned by {name} {when}', { name: trip.plannedBy ?? t('Sales'), when: fmtRelative(trip.createdAt) })}
              </p>
            </div>
          </div>
          {canHand &&
            (trip.ready ? (
              <Button icon={Send} onClick={() => setOpen(true)}>{t('Hand over')}</Button>
            ) : (
              <Badge tone="amber">
                <Clock className="size-3" />{' '}{t('Waiting for payment')}</Badge>
            ))}
        </div>
        <div className="mt-4">
          <LoadMeter way={way} totalKg={Number(trip.totalWeightKg)} compact={trip.specialCase} />
          {trip.specialCase && <p className="mt-1.5 text-xs text-amber-800">{t('Below the minimum: Sales decided to send it anyway.')}</p>}
        </div>
        {!trip.ready && <p className="mt-2 text-[13px] text-amber-800">{t('Finance has not confirmed {orders} yet. You can hand it over once they are paid.', { orders: trip.waiting.join(', ') })}</p>}
      </div>
      <ul className="divide-y divide-ink-100">
        {trip.orders.map((o: any) => {
          const paid = o.status === 'READY_AT_STORE' && o.paymentStatus === 'PAID';
          return (
            <li key={o.id} className="px-4 py-3 sm:px-5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="text-sm font-semibold text-ink-900">
                  {o.customerName}{' '}
                  <Link to={`/admin/orders/${o.id}`} className="font-medium text-brand hover:underline">
                    {o.orderNumber}
                  </Link>{' '}
                  {!paid && <Badge tone="amber">{t('Not paid yet')}</Badge>}
                </p>
                <p className="tabular text-sm font-bold text-ink-900">{formatWeight(o.totalWeightKg)}</p>
              </div>
              <p className="mt-0.5 text-[13px] text-ink-600">{o.items.map((i: any) => `${i.quantity}× ${i.name}`).join(', ')}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-ink-500">
                <MapPin className="size-3" />
                {o.deliveryAddressLine}
                {o.deliveryDistrict && `, ${o.deliveryDistrict}`}
                {o.deliveryContactPhone && (
                  <>
                    {' '}
                    · <Phone className="size-3" /> {o.deliveryContactPhone}
                  </>
                )}
                {o.preferredDate && ` · ${t('for {date}', { date: fmtDate(o.preferredDate) })}`}
              </p>
            </li>
          );
        })}
      </ul>
      {trip.notes && <p className="border-t border-ink-100 px-4 py-2.5 text-[13px] text-ink-600 sm:px-5">{t('Note from Sales: {notes}', { notes: trip.notes })}</p>}
      {open && <HandoverModal trip={trip} drivers={drivers} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function Ready() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['store-trips'], queryFn: () => api.get('/admin/store/trips'), refetchInterval: 30_000 });
  if (q.isLoading) return <LoadingBlock rows={6} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const trips: any[] = q.data.trips;
  const ready = trips.filter((item) => item.ready);
  const waiting = trips.filter((item) => !item.ready);
  if (!trips.length)
    return (
      <Card>
        <EmptyState icon={CheckCircle2} title={t('No trips planned')} description={t('When Sales plans a trip it appears here. Hand it to a driver once every order in it is paid.')} />
      </Card>
    );
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-500">{t('Sales decides which orders leave together. Load the trip, then record which driver took it. The customers are told straight away.')}</p>
      {ready.map((item) => (
        <TripCard key={item.id} trip={item} drivers={q.data.drivers} canHand={can('store.handover')} />
      ))}
      {waiting.length > 0 && (
        <>
          <h2 className="pt-2 text-sm font-semibold text-ink-700">{t('Planned, waiting for payment')}</h2>
          {waiting.map((item) => (
            <TripCard key={item.id} trip={item} drivers={q.data.drivers} canHand={can('store.handover')} />
          ))}
        </>
      )}
    </div>
  );
}

function History() {
  const { can } = useAuth();
  const { deliveryWays } = useConfig();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<any>(null);
  const q = useQuery({ queryKey: ['handovers', page], queryFn: () => api.get(`/admin/store/handovers?page=${page}&pageSize=20`), placeholderData: keepPreviousData });
  if (q.isLoading) return <LoadingBlock rows={6} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.rows.length)
    return (
      <Card>
        <EmptyState icon={Send} title={t('No trips handed over yet')} />
      </Card>
    );
  return (
    <Card>
      <ul className="divide-y divide-ink-100">
        {q.data.rows.map((h: any) => (
          <li key={h.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-900">
                {h.reference}
                <span className="font-normal text-ink-500">{fmtDateTime(h.handedOverAt ?? h.createdAt)}</span>
                {h.specialCase && <Badge tone="amber">{t('Below minimum')}</Badge>}
                {h.trips > 1 && <Badge tone="blue">{tn(h.trips, '{n} trip', '{n} trips')}</Badge>}
              </p>
              <p className="mt-0.5 text-[13px] text-ink-700">
                {findWay(deliveryWays, h.deliveryWay)?.label ?? h.deliveryWay} · {h.driverName} ·{' '}
                <a href={`tel:${h.driverPhone}`} className="text-brand">
                  {h.driverPhone}
                </a>
                {h.vehiclePlate && ` · ${h.vehiclePlate}`}
              </p>
              <p className="mt-0.5 text-xs text-ink-500">
                {tn(h.orderCount, '{n} order', '{n} orders')} · {formatWeight(h.totalWeightKg)} ·{' '}
                {h.orders?.map((o: any, i: number) => (
                  <span key={o.id}>
                    {i > 0 && ', '}
                    <Link to={`/admin/orders/${o.id}`} className="hover:text-brand hover:underline">
                      {o.orderNumber}
                    </Link>
                  </span>
                ))}
                {h.handedOverBy && ` · by ${h.handedOverBy}`}
              </p>
            </div>
            {can('store.handover') && (
              <Button size="xs" variant="ghost" icon={Pencil} onClick={() => setEditing(h)}>{t('Edit driver')}</Button>
            )}
          </li>
        ))}
      </ul>
      <div className="border-t border-ink-100 px-4 py-2">
        <Pagination page={page} pageSize={20} total={q.data.total} onPage={setPage} />
      </div>
      {editing && <EditDriverModal handover={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

export default function Store() {
  const [params, setParams] = useSearchParams();
  const counts = useTaskCounts().data;
  const tab = params.get('tab') === 'history' ? 'history' : 'ready';
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={t('Store')} subtitle={t('Trips planned by Sales. When every order in a trip is paid, record the driver and hand it over.')} />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(item) => setParams(item === 'ready' ? {} : { tab: item })}
        tabs={[
          { value: 'ready', label: t('Trips to hand over'), count: counts?.store },
          { value: 'history', label: t('Handed over') },
        ]}
      />
      {tab === 'ready' ? <Ready /> : <History />}
    </div>
  );
}
