import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, MapPin, Plus, Route, Trash2, X } from 'lucide-react';
import { checkLoad, findWay, formatRange, formatWeight, sumWeightsKg, type DeliveryWay, type DeliveryWayCode } from '@jgo/shared';
import { api, ApiError } from '../../lib/api';
import { useConfig } from '../../lib/branding';
import { fmtDate } from '../../lib/format';
import { LoadMeter, WayIcon } from '../../components/flow';
import { useRefreshAll } from '../../components/orderActions';
import { Badge, Button, Card, ConfirmDialog, cx, EmptyState, ErrorState, LoadingBlock, useToast } from '../../components/ui';
import { t, tn } from '../../lib/i18n';

/** Paid or not: the only thing that decides whether the store can send it. */
function PayBadge({ o }: { o: any }) {
  return o.paymentStatus === 'PAID' && o.status === 'READY_AT_STORE' ? <Badge tone="green">{t('Paid')}</Badge> : <Badge tone="amber">{t('Not paid yet')}</Badge>;
}

function OrderLine({ o, action }: { o: any; action?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ink-900">
          {o.customerName}{' '}
          <Link to={`/admin/orders/${o.id}`} className="font-medium text-brand hover:underline" onClick={(e) => e.stopPropagation()}>
            {o.orderNumber}
          </Link>
        </p>
        <p className="mt-0.5 text-[13px] text-ink-600">{o.items.map((i: any) => `${i.quantity}× ${i.name}`).join(', ')}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-ink-500">
          <MapPin className="size-3" />
          {o.deliveryAddressLine}
          {o.deliveryDistrict && `, ${o.deliveryDistrict}`}
          {o.preferredDate && ` · ${t('for {date}', { date: fmtDate(o.preferredDate) })}`}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="tabular text-sm font-bold text-ink-900">{formatWeight(o.totalWeightKg)}</span>
        <PayBadge o={o} />
        {action}
      </div>
    </div>
  );
}

/**
 * Runs a planning call; if the load would be under the minimum, asks Sales
 * to confirm the special case and repeats the call with that answer.
 */
function useBelowMinimumConfirm() {
  const toast = useToast();
  const refresh = useRefreshAll();
  const [pending, setPending] = useState<null | { message: string; run: (below: boolean) => Promise<unknown>; done: string }>(null);
  const m = useMutation({
    mutationFn: ({ run, below }: { run: (below: boolean) => Promise<unknown>; below: boolean; done: string }) => run(below),
    onSuccess: (_r, v) => {
      toast.success(v.done);
      setPending(null);
      refresh();
    },
    onError: (e, v) => {
      if (e instanceof ApiError && e.code === 'BELOW_MINIMUM' && !v.below) setPending({ message: e.message, run: v.run, done: v.done });
      else toast.error(e);
    },
  });
  const go = (run: (below: boolean) => Promise<unknown>, done: string) => m.mutate({ run, below: false, done });
  const dialog = (
    <ConfirmDialog
      open={!!pending}
      onClose={() => setPending(null)}
      title={t('Send this trip below the minimum?')}
      description={t('The usual rule is to wait until there are enough orders. Send it anyway only if it can\'t wait. It is recorded as a special case.')}
      confirmLabel={t('Yes, send below the minimum')}
      tone="accent"
      loading={m.isPending}
      onConfirm={() => pending && m.mutate({ run: pending.run, below: true, done: pending.done })}
    >
      <p className="text-sm font-semibold text-ink-800">{pending?.message}</p>
    </ConfirmDialog>
  );
  return { go, busy: m.isPending, dialog };
}

function TripCard({ trip, way, selected, onAddSelected }: { trip: any; way: DeliveryWay; selected: any[]; onAddSelected: () => void }) {
  const toast = useToast();
  const refresh = useRefreshAll();
  const [cancelling, setCancelling] = useState(false);
  const remove = useMutation({
    mutationFn: (orderId: number) => api.del(`/admin/store/trips/orders/${orderId}`),
    onSuccess: () => {
      toast.success(t('Taken out of the trip'));
      refresh();
    },
    onError: toast.error,
  });
  const cancel = useMutation({
    mutationFn: () => api.del(`/admin/store/trips/${trip.id}`),
    onSuccess: () => {
      toast.success(t('{trip} cancelled. Its orders are back in the list to plan.', { trip: trip.reference }));
      setCancelling(false);
      refresh();
    },
    onError: toast.error,
  });
  return (
    <div className={cx('rounded-xl border p-4', trip.ready ? 'border-emerald-200 bg-emerald-50/40' : 'border-ink-200 bg-white')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-ink-900">
          <Route className="size-4 text-brand" />
          {trip.reference}
          {trip.specialCase && <Badge tone="amber">{t('Below minimum')}</Badge>}
          {trip.ready ? (
            <Badge tone="green">{t('Ready for the store')}</Badge>
          ) : (
            <Badge tone="amber">
              <Clock className="size-3" />{' '}{t('Waiting for payment')}</Badge>
          )}
        </p>
        <div className="flex gap-1.5">
          {selected.length > 0 && (
            <Button size="xs" variant="secondary" icon={Plus} onClick={onAddSelected}>{t('Add {length} selected', { length: selected.length })}</Button>
          )}
          <Button size="xs" variant="ghost" icon={Trash2} className="text-red-600 hover:bg-red-50" onClick={() => setCancelling(true)}>{t('Cancel trip')}</Button>
        </div>
      </div>
      <div className="mt-3">
        <LoadMeter way={way} totalKg={Number(trip.totalWeightKg)} />
      </div>
      <ul className="mt-3 divide-y divide-ink-100 rounded-lg border border-ink-100 bg-white">
        {trip.orders.map((o: any) => (
          <li key={o.id} className="flex items-start gap-2 px-3 py-2.5">
            <OrderLine
              o={o}
              action={
                <button
                  type="button"
                  onClick={() => remove.mutate(o.id)}
                  disabled={remove.isPending}
                  className="focus-ring inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-ink-500 hover:bg-ink-100 hover:text-red-600"
                >
                  <X className="size-3" />{' '}{t('Take out')}</button>
              }
            />
          </li>
        ))}
      </ul>
      {!trip.ready && trip.waiting.length > 0 && <p className="mt-2 text-xs text-amber-800">{t('The store can send it once Finance confirms {orders}.', { orders: trip.waiting.join(', ') })}</p>}
      <ConfirmDialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        title={t('Cancel {trip}?', { trip: trip.reference })}
        description={t('The orders stay accepted and go back to the list of orders to plan.')}
        confirmLabel={t('Cancel trip')}
        tone="danger"
        loading={cancel.isPending}
        onConfirm={() => cancel.mutate()}
      />
    </div>
  );
}

function WaySection({ way, orders, trips }: { way: DeliveryWay; orders: any[]; trips: any[] }) {
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const { go, busy, dialog } = useBelowMinimumConfirm();
  const chosen = orders.filter((o) => selected.has(o.id));
  const chosenKg = Number(sumWeightsKg(chosen.map((o) => o.totalWeightKg)));
  const waitingKg = Number(sumWeightsKg(orders.map((o) => o.totalWeightKg)));
  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const plan = () =>
    go(
      (below) => api.post('/admin/store/trips', { orderIds: chosen.map((o) => o.id), sendBelowMinimum: below }).then((r) => (setSelected(new Set()), r)),
      tn(chosen.length, 'Trip planned with {n} order', 'Trip planned with {n} orders'),
    );
  const addTo = (trip: any) =>
    go(
      (below) => api.post(`/admin/store/trips/${trip.id}/orders`, { orderIds: chosen.map((o) => o.id), sendBelowMinimum: below }).then((r) => (setSelected(new Set()), r)),
      t('Added to {trip}', { trip: trip.reference }),
    );
  const preview = checkLoad(way, chosenKg);
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-3 border-b border-ink-100 p-4 sm:px-5">
        <span className="grid size-10 place-items-center rounded-xl bg-brand text-white">
          <WayIcon code={way.code} className="size-5" />
        </span>
        <div>
          <h2 className="text-[17px] font-bold text-ink-900">{way.label}</h2>
          <p className="text-[13px] text-ink-500">
            {way.area === 'KIGALI' ? t('Kigali') : t('Outside Kigali')} · {t('{range} per trip', { range: formatRange(way) })}</p>
        </div>
      </div>

      {trips.length > 0 && (
        <div className="space-y-3 border-b border-ink-100 p-4 sm:px-5">
          <p className="text-[13px] font-semibold text-ink-700">{t('Planned trips')}</p>
          {trips.map((item) => (
            <TripCard key={item.id} trip={item} way={way} selected={chosen} onAddSelected={() => addTo(item)} />
          ))}
        </div>
      )}

      <div className="p-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-semibold text-ink-700">{t('Not in a trip yet')}{' '}{orders.length > 0 && <span className="font-normal text-ink-500">· {tn(orders.length, '{n} order', '{n} orders')}, {formatWeight(waitingKg)}</span>}
          </p>
          {orders.length > 1 && (
            <Button size="xs" variant="ghost" onClick={() => setSelected(selected.size === orders.length ? new Set() : new Set(orders.map((o) => o.id)))}>
              {selected.size === orders.length ? t('Clear') : t('Select all')}
            </Button>
          )}
        </div>
        {orders.length === 0 ? (
          <p className="mt-2 text-sm text-ink-500">{t('Every accepted {label} order is on a trip.', { label: way.label })}</p>
        ) : (
          <>
            <ul className="mt-2 divide-y divide-ink-100 rounded-lg border border-ink-100">
              {orders.map((o) => (
                <li key={o.id}>
                  <label className={cx('flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-ink-50', selected.has(o.id) && 'bg-brand/5')}>
                    <input type="checkbox" className="mt-1 size-4 accent-[var(--brand)]" checked={selected.has(o.id)} onChange={() => toggle(o.id)} aria-label={t('Select {order}', { order: o.orderNumber })} />
                    <OrderLine o={o} />
                  </label>
                </li>
              ))}
            </ul>
            {chosen.length > 0 && (
              <div className="mt-3 rounded-xl border border-brand/30 bg-brand/5 p-3">
                <LoadMeter way={way} totalKg={chosenKg} />
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button icon={Route} loading={busy} onClick={plan}>{tn(chosen.length, 'Plan a trip with {n} order', 'Plan a trip with {n} orders')}
                  </Button>
                  {preview.state === 'BELOW_MIN' && <span className="text-xs text-amber-800">{t('Below the minimum: you\'ll be asked to confirm.')}</span>}
                </div>
              </div>
            )}
          </>
        )}
      </div>
      {dialog}
    </Card>
  );
}

/** Sales' trip planning: which accepted orders leave together. */
export function TripPlanner() {
  const { deliveryWays } = useConfig();
  const q = useQuery({ queryKey: ['trip-planning'], queryFn: () => api.get('/admin/store/planning'), refetchInterval: 30_000 });
  const sections = useMemo(() => {
    const orders: any[] = q.data?.orders ?? [];
    const trips: any[] = q.data?.trips ?? [];
    return deliveryWays
      .map((w) => ({ way: w, orders: orders.filter((o) => o.deliveryWay === w.code), trips: trips.filter((item) => item.deliveryWay === w.code) }))
      .filter((s) => s.orders.length || s.trips.length);
  }, [q.data, deliveryWays]);
  if (q.isLoading) return <LoadingBlock rows={6} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!sections.length)
    return (
      <Card>
        <EmptyState icon={CheckCircle2} title={t('Nothing to plan')} description={t('Accepted orders appear here so you can decide which ones leave together.')} />
      </Card>
    );
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-500">{t('Tick the orders that should leave together and plan a trip. You can plan orders that are still waiting for payment: the store sends the trip once all of them are paid.')}</p>
      {sections.map((s) => (
        // Keyed by the waiting orders so a stale selection never survives a refresh.
        <WaySection key={s.way.code + s.orders.map((o) => o.id).join(',')} way={findWay(deliveryWays, s.way.code as DeliveryWayCode)!} orders={s.orders} trips={s.trips} />
      ))}
    </div>
  );
}
