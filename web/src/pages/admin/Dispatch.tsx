import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Layers,
  MapPinned,
  PackageOpen,
  Plus,
  RefreshCw,
  Route as RouteIcon,
  Truck,
  UserRound,
  Waypoints,
  Wrench,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate, fmtKg, fmtRelative, fmtWindow, formatMoney } from '../../lib/format';
import { MapView, ROUTE_COLORS, type MapMarker } from '../../components/MapView';
import { AssignDriverModal, PlanTripModal, useAckMutation } from '../../components/dispatch';
import { DeliveryStatusBadge, OrderStatusBadge } from '../../components/status';
import { Alert, Badge, Button, Checkbox, EmptyState, ErrorState, LoadingBlock, ProgressBar, Tabs, cx, useToast } from '../../components/ui';
import { t } from '../../i18n';

type Tab = 'suggested' | 'unassigned' | 'awaiting' | 'trips';

const SINGLE_REASON: Record<string, string> = {
  get NO_NEARBY_ORDERS() { return t('dsp.noCompatibleOrderNearby'); },
  get NO_COORDINATES() { return t('dsp.missingMapLocation'); },
  get EXCEEDS_TRUCK_CAPACITY() { return t('dsp.heavierThanAnyAvailable'); },
  get SCHEDULE_CONFLICT() { return t('dsp.nearbyOrdersHaveConflicting'); },
};

function Kpi({ label, value, tone = 'default', icon: Icon, onClick, active }: { label: string; value: number; tone?: 'default' | 'warning' | 'danger' | 'success'; icon: typeof Truck; onClick?: () => void; active?: boolean }) {
  const t = { default: 'text-ink-700', warning: 'text-amber-600', danger: 'text-red-600', success: 'text-emerald-600' }[tone];
  return (
    <button onClick={onClick} className={cx('focus-ring flex min-w-[132px] items-center gap-2.5 rounded-lg border bg-white px-3 py-2 text-left transition', active ? 'border-brand ring-1 ring-brand' : 'border-ink-200 hover:border-ink-300')}>
      <Icon className={cx('size-4 shrink-0', t)} />
      <span>
        <span className={cx('tabular block text-lg leading-none font-semibold', value > 0 ? t : 'text-ink-400')}>{value}</span>
        <span className="mt-0.5 block text-[11px] whitespace-nowrap text-ink-500">{label}</span>
      </span>
    </button>
  );
}

export default function Dispatch() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>('suggested');
  const [focus, setFocus] = useState<string | null>(null); // 's:key' | 'g:id' | 'd:id' | 'o:id'
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [plan, setPlan] = useState<Parameters<typeof PlanTripModal>[0]['target']>(null);
  const [assign, setAssign] = useState<any>(null);
  const q = useQuery({ queryKey: ['dispatch-board'], queryFn: () => api.get('/admin/dispatch/board'), refetchInterval: 30_000 });
  const refresh = () => qc.invalidateQueries({ predicate: (x) => ['dispatch-board', 'groups', 'deliveries', 'admin-orders'].includes(String(x.queryKey[0])) });

  const createGroup = useAckMutation((body: Record<string, unknown>) => api.post('/admin/dispatch/groups', body), () => {
    toast.success(t('dsp.deliveryGroupConfirmed'));
    setSelected(new Set());
    setFocus(null);
    refresh();
  });
  const addToGroup = useAckMutation((b: Record<string, unknown>) => api.post(`/admin/dispatch/groups/${b.groupId}/orders`, { orderIds: b.orderIds, acknowledgeWarnings: b.acknowledgeWarnings }), () => {
    toast.success(t('dsp.orderAddedToGroup'));
    refresh();
  });

  const d = q.data;
  const s = d?.suggestions;
  const allUnassigned: any[] = useMemo(() => {
    if (!s) return [];
    const inSuggestion = s.groups.flatMap((g: any) => g.orders);
    return [...inSuggestion, ...s.singles.map((x: any) => x.order)].sort((a: any, b: any) => a.id - b.id);
  }, [s]);

  // ---- Map layers depend on the active tab and focused item
  const map = useMemo(() => {
    if (!d) return { markers: [] as MapMarker[], routes: [] as any[] };
    const markers: MapMarker[] = [];
    const routes: any[] = [];
    const depot = d.depot;
    const tip = (o: any) => (
      <div className="text-xs">
        <p className="font-semibold">{o.orderNumber ?? o.customerName}</p>
        <p>{o.customerName}</p>
        <p>{fmtKg(o.weightKg)} · {fmtWindow(o.windowStart, o.windowEnd)}</p>
      </div>
    );
    if (tab === 'suggested' || tab === 'unassigned') {
      s.groups.forEach((g: any, gi: number) => {
        const color = ROUTE_COLORS[gi % ROUTE_COLORS.length];
        const isFocus = focus === `s:${g.key}`;
        const seq: number[] = g.route?.sequence ?? g.orderIds;
        seq.forEach((oid, i) => {
          const o = g.orders.find((x: any) => x.id === oid);
          markers.push({ id: `s${o.id}`, lat: o.lat, lng: o.lng, color, label: isFocus ? i + 1 : '', tooltip: tip(o), faded: !!focus && !isFocus, onClick: () => setFocus(`s:${g.key}`), ring: selected.has(o.id) });
        });
        if (isFocus && depot) routes.push({ id: g.key, color, points: [[depot.lat, depot.lng], ...seq.map((oid) => { const o = g.orders.find((x: any) => x.id === oid); return [o.lat, o.lng]; })] });
      });
      s.singles.forEach((x: any) => {
        const o = x.order;
        if (o.lat == null) return;
        markers.push({ id: `o${o.id}`, lat: o.lat, lng: o.lng, color: '#64748b', tooltip: tip(o), faded: !!focus && focus !== `o:${o.id}`, onClick: () => { setTab('unassigned'); setFocus(`o:${o.id}`); }, ring: selected.has(o.id) });
      });
    }
    if (tab === 'awaiting') {
      d.awaitingTruck.forEach((g: any, gi: number) => {
        const color = ROUTE_COLORS[gi % ROUTE_COLORS.length];
        g.orders.forEach((o: any) => markers.push({ id: `g${o.id}`, lat: o.lat, lng: o.lng, color, tooltip: tip(o), faded: !!focus && focus !== `g:${g.id}`, onClick: () => setFocus(`g:${g.id}`) }));
      });
    }
    if (tab === 'trips') {
      [...d.awaitingDriver, ...d.scheduled, ...d.inProgress].forEach((t: any, ti: number) => {
        const color = ROUTE_COLORS[ti % ROUTE_COLORS.length];
        const isFocus = focus === `d:${t.id}`;
        t.stops.forEach((st: any) =>
          markers.push({ id: `t${st.id}`, lat: st.lat, lng: st.lng, color: st.status === 'DELIVERED' ? '#16a34a' : st.status === 'FAILED' ? '#dc2626' : color, label: st.sequence, faded: !!focus && !isFocus, tooltip: <div className="text-xs"><p className="font-semibold">{t.reference} · stop {st.sequence}</p><p>{st.customerName}</p><p>ETA {st.plannedArrival ?? '—'} · {st.status.toLowerCase()}</p></div>, onClick: () => setFocus(`d:${t.id}`) }),
        );
        if ((!focus || isFocus) && depot) {
          routes.push({ id: t.id, color, dashed: t.routeSource !== 'ROAD', points: t.routeGeometry ?? [[Number(t.depotLat), Number(t.depotLng)], ...t.stops.map((st: any) => [st.lat, st.lng])] });
        }
      });
    }
    return { markers, routes };
  }, [d, s, tab, focus, selected]);

  if (q.isLoading) return <div className="p-6"><LoadingBlock rows={10} /></div>;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const vehicles = d.inProgress.filter((t: any) => t.lastLocation).map((t: any) => ({ id: t.id, lat: t.lastLocation.lat, lng: t.lastLocation.lng, label: `${t.truck.code} · ${t.driver?.name ?? ''}`, stale: t.lastLocation.stale, at: fmtRelative(t.lastLocation.receivedAt) }));
  const focusedSuggestion = focus?.startsWith('s:') ? s.groups.find((g: any) => `s:${g.key}` === focus) : null;
  const availableTrucks = d.fleet.trucks.filter((t: any) => t.state === 'AVAILABLE').length;
  const selectedOrders = allUnassigned.filter((o) => selected.has(o.id));
  const selectedWeight = selectedOrders.reduce((sum, o) => sum + Number(o.weightKg), 0);

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      {/* KPI strip */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-ink-200 bg-white px-4 py-3">
        <div className="mr-2">
          <h1 className="text-lg font-semibold tracking-tight">{t('admin.nav.dispatchBoard')}</h1>
          <p className="text-xs text-ink-500">Proximity {d.settings.dispatch.proximityKm} km · max {d.settings.dispatch.maxStopsPerGroup} stops · loading limit {d.settings.dispatch.loadingLimitPercent}%</p>
        </div>
        <div className="scroll-thin flex flex-1 gap-2 overflow-x-auto pb-0.5">
          <Kpi label={t('dsp.awaitingGrouping')} value={allUnassigned.length} icon={PackageOpen} tone="warning" onClick={() => setTab('unassigned')} active={tab === 'unassigned'} />
          <Kpi label={t('dsp.suggestedGroups')} value={s.groups.length} icon={Waypoints} onClick={() => setTab('suggested')} active={tab === 'suggested'} />
          <Kpi label={t('dsp.singleOrders')} value={s.singles.length} icon={MapPinned} onClick={() => setTab('unassigned')} />
          <Kpi label={t('grp.awaitingTruck')} value={d.awaitingTruck.length} icon={Layers} tone="warning" onClick={() => setTab('awaiting')} active={tab === 'awaiting'} />
          <Kpi label={t('enum.deliveryStatus.AWAITING_DRIVER')} value={d.awaitingDriver.length} icon={UserRound} tone="warning" onClick={() => setTab('trips')} />
          <Kpi label={t('dsp.deliveringNow')} value={d.inProgress.length} icon={Truck} tone="success" onClick={() => setTab('trips')} active={tab === 'trips'} />
          <Kpi label={t('dsp.delayed')} value={d.delayed.length} icon={Clock} tone="danger" onClick={() => setTab('trips')} />
          <Kpi label={t('ov.trucksAvailable')} value={availableTrucks} icon={Truck} />
        </div>
        <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => q.refetch()} loading={q.isFetching}>
          {t('dsp.refresh')}
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left work queue */}
        <section className="flex min-h-0 w-full shrink-0 flex-col border-ink-200 bg-white lg:w-[420px] lg:border-r">
          <Tabs
            className="px-2"
            value={tab}
            onChange={(v) => { setTab(v); setFocus(null); }}
            tabs={[
              { value: 'suggested', label: t('dsp.suggested'), count: s.groups.length },
              { value: 'unassigned', label: t('del.unassigned'), count: allUnassigned.length },
              { value: 'awaiting', label: t('dsp.needTruck'), count: d.awaitingTruck.length },
              { value: 'trips', label: t('deld.trips'), count: d.awaitingDriver.length + d.scheduled.length + d.inProgress.length },
            ]}
          />
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
            {tab === 'suggested' && (
              <div className="space-y-2.5 p-3">
                {!s.groups.length ? (
                  <EmptyState icon={Waypoints} title={t('dsp.noGroupingOpportunitiesRight')} description={t('dsp.suggestionsAppearWhenTwo')} />
                ) : (
                  s.groups.map((g: any, gi: number) => {
                    const isFocus = focus === `s:${g.key}`;
                    return (
                      <article key={g.key} className={cx('rounded-xl border transition', isFocus ? 'border-brand shadow-card ring-1 ring-brand' : 'border-ink-200 hover:border-ink-300')}>
                        <button className="w-full p-3 text-left" onClick={() => setFocus(isFocus ? null : `s:${g.key}`)}>
                          <div className="flex items-center gap-2">
                            <span className="size-3 rounded-full" style={{ background: ROUTE_COLORS[gi % ROUTE_COLORS.length] }} />
                            <span className="text-sm font-semibold">{g.orderIds.length} orders · {g.customerCount} customers</span>
                            <span className="ml-auto text-xs text-ink-500">within {g.maxSpreadKm} km</span>
                          </div>
                          <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                            <div><p className="text-ink-500">{t('orders.weight')}</p><p className="tabular font-medium">{fmtKg(g.totalWeightKg)}</p></div>
                            <div><p className="text-ink-500">{t('grp.cylinders')}</p><p className="tabular font-medium">{g.totalQuantity}</p></div>
                            <div><p className="text-ink-500">{t('grp.value')}</p><p className="tabular font-medium">{formatMoney(g.totalValue)}</p></div>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                            {g.preferredDate && <Badge tone="gray" dot={false}>{fmtDate(g.preferredDate)}</Badge>}
                            <Badge tone="gray" dot={false}>{fmtWindow(g.window.start, g.window.end)}</Badge>
                            {g.recommendedTruck ? <Badge tone="green">{g.recommendedTruck.code} · {(g.recommendedTruck.capacityKg / 1000).toLocaleString()} t · {g.recommendedTruck.utilizationPercent}% load</Badge> : <Badge tone="red">{t('dsp.noTruckFree')}</Badge>}
                            {!g.allReady && <Badge tone="amber">{t('dsp.someOrdersStillIn')}</Badge>}
                          </div>
                        </button>
                        {isFocus && (
                          <div className="border-t border-ink-100 p-3">
                            <p className="mb-1.5 text-[11px] font-semibold tracking-wide text-ink-500 uppercase">Proposed sequence {g.route && `· ${g.route.totalDistanceKm} km straight-line`}</p>
                            <ol className="space-y-1.5">
                              {(g.route?.stops ?? g.orderIds.map((id: number, i: number) => ({ id, sequence: i + 1 }))).map((st: any) => {
                                const o = g.orders.find((x: any) => x.id === st.id);
                                return (
                                  <li key={st.id} className="flex items-start gap-2 text-sm">
                                    <span className="tabular grid size-5 shrink-0 place-items-center rounded-full bg-ink-800 text-[10px] font-semibold text-white">{st.sequence}</span>
                                    <span className="min-w-0 flex-1">
                                      <Link to={`/admin/orders/${o.id}`} className="font-medium hover:text-brand">{o.customerName}</Link>
                                      <span className="block text-xs text-ink-500">{o.orderNumber} · {fmtKg(o.weightKg)}{st.arrivalTime && ` · ETA ${st.arrivalTime}`}</span>
                                    </span>
                                    <OrderStatusBadge status={o.status} />
                                  </li>
                                );
                              })}
                            </ol>
                            {can('dispatch.manage_groups') && (
                              <Button className="mt-3 w-full" icon={CheckCircle2} loading={createGroup.isPending} onClick={() => createGroup.mutate({ orderIds: g.orderIds, source: 'SUGGESTED' })}>
                                {t('dsp.confirmThisGroup')}
                              </Button>
                            )}
                            <p className="mt-2 text-center text-[11px] text-ink-500">{t('dsp.confirmingCreatesADelivery')}</p>
                          </div>
                        )}
                      </article>
                    );
                  })
                )}
                {s.additions.length > 0 && (
                  <div className="rounded-xl border border-dashed border-violet-300 bg-violet-50/50 p-3">
                    <p className="text-xs font-semibold text-violet-900">{t('dsp.canJoinAnExisting')}</p>
                    <ul className="mt-2 space-y-1.5">
                      {s.additions.map((a: any) => (
                        <li key={a.orderId} className="flex items-center justify-between gap-2 text-sm">
                          <span>
                            {a.orderNumber} → <span className="font-medium">{a.groupReference}</span>
                            <span className="block text-xs text-ink-500">{a.distanceToCentroidKm} km from group · new load {fmtKg(a.newTotalWeightKg)}</span>
                          </span>
                          {can('dispatch.manage_groups') && <Button size="xs" variant="secondary" onClick={() => addToGroup.mutate({ groupId: a.groupId, orderIds: [a.orderId] })}>{t('shop.add')}</Button>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {tab === 'unassigned' && (
              <div>
                {selected.size > 0 && (
                  <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-ink-200 bg-brand/5 px-3 py-2 text-sm">
                    <span className="font-medium">{selected.size} selected · {fmtKg(selectedWeight)}</span>
                    {can('dispatch.manage_groups') && (
                      <Button size="xs" className="ml-auto" icon={Plus} disabled={selected.size < 2} loading={createGroup.isPending} onClick={() => createGroup.mutate({ orderIds: [...selected], source: 'MANUAL' })}>
                        {t('dsp.createGroup')}
                      </Button>
                    )}
                    <Button size="xs" variant="ghost" onClick={() => setSelected(new Set())}>{t('ao.clear')}</Button>
                  </div>
                )}
                {!allUnassigned.length ? (
                  <EmptyState icon={CheckCircle2} title={t('dsp.nothingWaiting')} description={t('dsp.allApprovedOrdersAre')} />
                ) : (
                  <ul className="divide-y divide-ink-100">
                    {allUnassigned.map((o: any) => {
                      const single = s.singles.find((x: any) => x.orderId === o.id);
                      const ready = o.status === 'READY_FOR_DISPATCH';
                      return (
                        <li key={o.id} className={cx('flex gap-2.5 px-3 py-2.5', focus === `o:${o.id}` && 'bg-brand/5')} onMouseEnter={() => setFocus(`o:${o.id}`)}>
                          {can('dispatch.manage_groups') && (
                            <div className="pt-0.5">
                              <Checkbox label={<span className="sr-only">Select {o.orderNumber}</span>} checked={selected.has(o.id)} onChange={(v) => setSelected((prev) => { const n = new Set(prev); if (v) n.add(o.id); else n.delete(o.id); return n; })} />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <Link to={`/admin/orders/${o.id}`} className="text-sm font-medium hover:text-brand">{o.customerName}</Link>
                              <span className="ml-auto"><OrderStatusBadge status={o.status} /></span>
                            </div>
                            <p className="text-xs text-ink-500">{o.orderNumber} · {o.district ?? o.addressLine} · {fmtKg(o.weightKg)} · {o.preferredDate ? fmtDate(o.preferredDate) : 'any day'} {fmtWindow(o.windowStart, o.windowEnd)}</p>
                            {single && <p className="mt-0.5 text-[11px] text-ink-500">Single: {SINGLE_REASON[single.reason]}{single.nearestDistanceKm != null && ` · nearest order ${single.nearestDistanceKm} km`}</p>}
                            {!single && <p className="mt-0.5 text-[11px] text-violet-700">{t('dsp.partOfASuggested')}</p>}
                          </div>
                          {can('dispatch.assign') && single && (
                            <Button size="xs" variant="secondary" disabled={!ready} title={ready ? t('dsp.planAsASingle') : t('dsp.orderIsNotReady')} onClick={() => setPlan({ orderId: o.id, label: o.orderNumber, weightKg: o.weightKg, stops: 1, plannedDate: o.preferredDate, allReady: ready })}>
                              {t('dsp.planSingle')}
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            {tab === 'awaiting' && (
              <div className="space-y-2.5 p-3">
                {!d.awaitingTruck.length ? (
                  <EmptyState icon={Layers} title={t('dsp.noGroupsAwaitingA')} />
                ) : (
                  d.awaitingTruck.map((g: any, gi: number) => (
                    <article key={g.id} className={cx('rounded-xl border p-3', focus === `g:${g.id}` ? 'border-brand ring-1 ring-brand' : 'border-ink-200')} onMouseEnter={() => setFocus(`g:${g.id}`)}>
                      <div className="flex items-center gap-2">
                        <span className="size-3 rounded-full" style={{ background: ROUTE_COLORS[gi % ROUTE_COLORS.length] }} />
                        <Link to={`/admin/groups?focus=${g.id}`} className="text-sm font-semibold hover:text-brand">{g.reference}</Link>
                        <span className="ml-auto text-xs text-ink-500">{g.plannedDate && fmtDate(g.plannedDate)}</span>
                      </div>
                      <p className="mt-1 text-xs text-ink-600">{g.orders.map((o: any) => o.customerName).join(' · ')}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Badge tone="gray" dot={false}>{g.orders.length} stops</Badge>
                        <Badge tone="gray" dot={false}>{fmtKg(g.totalWeightKg)}</Badge>
                        {g.recommendedTruck ? <Badge tone="green">Suggest {g.recommendedTruck.code} ({(g.recommendedTruck.capacityKg / 1000).toLocaleString()} t)</Badge> : <Badge tone="red">{t('dsp.noTruckFree')}</Badge>}
                        {!g.allReady && <Badge tone="amber">{t('dsp.notAllReady')}</Badge>}
                      </div>
                      {can('dispatch.assign') && (
                        <Button size="sm" className="mt-3 w-full" icon={Truck} onClick={() => setPlan({ groupId: g.id, label: g.reference, weightKg: g.totalWeightKg, stops: g.orders.length, plannedDate: g.plannedDate, allReady: g.allReady })}>
                          {t('grp.assignTruckDriver')}
                        </Button>
                      )}
                    </article>
                  ))
                )}
              </div>
            )}

            {tab === 'trips' && (
              <div className="space-y-2.5 p-3">
                {d.delayed.length > 0 && (
                  <Alert tone="warning" title={`${d.delayed.length} trip(s) running behind plan`}>
                    {d.delayed.map((t: any) => `${t.reference}: ${t.delayedReason}`).join(' · ')}
                  </Alert>
                )}
                {[...d.inProgress, ...d.scheduled, ...d.awaitingDriver].length === 0 && <EmptyState icon={RouteIcon} title={t('dsp.noOpenTrips')} />}
                {[...d.inProgress, ...d.scheduled, ...d.awaitingDriver].map((t: any) => (
                  <article key={t.id} className={cx('rounded-xl border p-3', focus === `d:${t.id}` ? 'border-brand ring-1 ring-brand' : 'border-ink-200')} onMouseEnter={() => setFocus(`d:${t.id}`)}>
                    <div className="flex items-center gap-2">
                      <Link to={`/admin/deliveries/${t.id}`} className="text-sm font-semibold hover:text-brand">{t.reference}</Link>
                      {t.groupReference && <span className="text-xs text-ink-500">{t.groupReference}</span>}
                      <span className="ml-auto"><DeliveryStatusBadge status={t.status} /></span>
                    </div>
                    <p className="mt-1 text-xs text-ink-600">
                      <Truck className="mr-1 inline size-3.5" />{t.truck.code} · {t.truck.registrationNumber} · {t.utilizationPercent}% load · <UserRound className="mr-0.5 ml-1 inline size-3.5" />{t.driver?.name ?? <span className="text-amber-700">{t('grp.noDriver')}</span>}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <ProgressBar value={t.stops.length ? (t.completedStops / t.stops.length) * 100 : 0} tone="green" />
                      <span className="tabular shrink-0 text-xs text-ink-600">{t.completedStops}/{t.stops.length} stops</span>
                    </div>
                    {t.delayedReason && <p className="mt-1.5 flex items-center gap-1 text-xs text-red-700"><AlertTriangle className="size-3.5" />{t.delayedReason}</p>}
                    {t.status === 'IN_PROGRESS' && (
                      <p className="mt-1 text-[11px] text-ink-500">{t.lastLocation ? `Driver location shared ${fmtRelative(t.lastLocation.receivedAt)}` : t('dsp.noLiveLocationShared')}</p>
                    )}
                    <div className="mt-2 flex gap-2">
                      {can('dispatch.assign') && ['AWAITING_DRIVER', 'SCHEDULED'].includes(t.status) && (
                        <Button size="xs" variant={t.driver ? 'secondary' : 'primary'} onClick={() => setAssign(t)}>
                          {t.driver ? t('deld.reassignDriver') : t('deld.assignDriver')}
                        </Button>
                      )}
                      <Button size="xs" variant="ghost" onClick={() => nav(`/admin/deliveries/${t.id}`)}>
                        {t('custd.details')} <ChevronRight className="size-3" />
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Map */}
        <section className="relative min-h-[360px] flex-1">
          <MapView className="absolute inset-0" depot={d.depot} markers={map.markers} routes={map.routes} vehicles={vehicles} fitKey={`${tab}:${focus && /^[sd]:/.test(focus) ? focus : ''}:${map.markers.length}`} />
          {focusedSuggestion && (
            <div className="pointer-events-none absolute top-3 left-3 z-[500] rounded-lg bg-white/95 px-3 py-2 text-xs shadow-card">
              <p className="font-semibold">Suggested route · {focusedSuggestion.orderIds.length} stops</p>
              <p className="text-ink-500">{t('dsp.numbersShowTheProposed')}</p>
            </div>
          )}
          <div className="pointer-events-none absolute bottom-3 left-3 z-[500] rounded-lg bg-white/95 px-3 py-2 text-[11px] text-ink-600 shadow-card">
            {t('dsp.dashedLinesStraightLine')}
          </div>
        </section>

        {/* Fleet panel */}
        <aside className="scroll-thin hidden w-[280px] shrink-0 overflow-y-auto border-l border-ink-200 bg-white xl:block">
          <div className="border-b border-ink-100 px-4 py-3">
            <h2 className="text-sm font-semibold">{t('admin.nav.fleet')}</h2>
            <p className="text-xs text-ink-500">{availableTrucks} of {d.fleet.trucks.length} trucks available</p>
          </div>
          <ul className="divide-y divide-ink-100">
            {d.fleet.trucks.map((t: any) => (
              <li key={t.id} className="px-4 py-2.5 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-medium">{t.code} <span className="font-normal text-ink-500">· {(t.capacityKg / 1000).toLocaleString()} t</span></span>
                  <Badge tone={t.state === 'AVAILABLE' ? 'green' : t.state === 'ON_TRIP' ? 'teal' : t.state === 'BOOKED' ? 'blue' : t.state === 'MAINTENANCE' ? 'amber' : 'gray'}>
                    {t.state === 'MAINTENANCE' && <Wrench className="size-3" />}
                    {t.state.replace(/_/g, ' ').toLowerCase()}
                  </Badge>
                </div>
                <p className="text-xs text-ink-500">{t.registrationNumber}{t.currentDelivery && ` · ${t.currentDelivery.reference}`}</p>
              </li>
            ))}
          </ul>
          <div className="border-y border-ink-100 px-4 py-3">
            <h2 className="text-sm font-semibold">{t('admin.nav.drivers')}</h2>
          </div>
          <ul className="divide-y divide-ink-100">
            {d.fleet.drivers.map((dr: any) => (
              <li key={dr.id} className="flex items-center justify-between gap-2 px-4 py-2 text-sm">
                <span className="truncate">{dr.name}</span>
                <Badge tone={dr.state === 'AVAILABLE' ? 'green' : dr.state === 'ON_TRIP' ? 'teal' : dr.state === 'BOOKED' ? 'blue' : 'gray'}>{dr.state.replace(/_/g, ' ').toLowerCase()}</Badge>
              </li>
            ))}
          </ul>
          {d.issues.length > 0 && (
            <>
              <div className="border-y border-ink-100 px-4 py-3">
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-red-700"><AlertTriangle className="size-4" /> {t('dsp.openIssues')}</h2>
              </div>
              <ul className="divide-y divide-ink-100">
                {d.issues.map((i: any) => (
                  <li key={i.id} className="px-4 py-2.5 text-sm">
                    <Link to={`/admin/deliveries/${i.deliveryId}`} className="font-medium hover:text-brand">{i.deliveryReference}</Link>
                    <p className="text-xs text-ink-600">{i.category.toLowerCase()}: {i.description}</p>
                    <p className="text-[11px] text-ink-400">{i.reporter} · {fmtRelative(i.createdAt)}</p>
                  </li>
                ))}
              </ul>
            </>
          )}
          {d.completedToday.length > 0 && (
            <p className="px-4 py-3 text-xs text-ink-500">{d.completedToday.length} trip(s) completed today.</p>
          )}
        </aside>
      </div>

      <PlanTripModal open={!!plan} onClose={() => setPlan(null)} target={plan} />
      <AssignDriverModal open={!!assign} onClose={() => setAssign(null)} delivery={assign} />
      {createGroup.dialog}
      {addToGroup.dialog}
    </div>
  );
}
