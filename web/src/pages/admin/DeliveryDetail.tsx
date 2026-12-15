import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Ban, Navigation, Phone, RefreshCw, Truck, UserRound, XCircle } from 'lucide-react';
import { failureReasonLabel } from '../../lib/labels';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate, fmtDateTime, fmtKg, fmtRelative, fmtTime } from '../../lib/format';
import { MapView } from '../../components/MapView';
import { AssignDriverModal } from '../../components/dispatch';
import { DeliveryStatusBadge, StopStatusBadge } from '../../components/status';
import { Alert, Button, Card, CardHeader, ConfirmDialog, DL, ErrorState, LoadingBlock, PageHeader, ProgressBar, Textarea, useToast } from '../../components/ui';
import { t } from '../../i18n';

export default function DeliveryDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const [assign, setAssign] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [removeStop, setRemoveStop] = useState<any>(null);
  const [resolve, setResolve] = useState<any>(null);
  const [resolution, setResolution] = useState('');
  const q = useQuery({ queryKey: ['delivery', id], queryFn: () => api.get(`/admin/dispatch/deliveries/${id}`), refetchInterval: 20_000 });
  const refresh = () => qc.invalidateQueries({ predicate: (x) => ['delivery', 'deliveries', 'dispatch-board', 'groups'].includes(String(x.queryKey[0])) });
  const replan = useMutation({ mutationFn: () => api.post(`/admin/dispatch/deliveries/${id}/replan`, {}), onSuccess: (r: any) => { toast.success(r.note ?? t('deld.routeRePlanned')); refresh(); }, onError: toast.error });
  const cancelM = useMutation({ mutationFn: (reason: string) => api.post(`/admin/dispatch/deliveries/${id}/cancel`, { reason }), onSuccess: () => { toast.success(t('deld.tripCancelledOrdersReturned')); setCancel(false); refresh(); }, onError: toast.error });
  const removeM = useMutation({ mutationFn: ({ stopId, reason }: { stopId: number; reason: string }) => api.post(`/admin/dispatch/deliveries/${id}/stops/${stopId}/remove`, { reason }), onSuccess: () => { toast.success(t('deld.stopRemovedOrderMarked')); setRemoveStop(null); refresh(); }, onError: toast.error });
  const resolveM = useMutation({ mutationFn: () => api.post(`/admin/dispatch/issues/${resolve.id}/resolve`, { resolution }), onSuccess: () => { toast.success(t('deld.issueResolved')); setResolve(null); setResolution(''); refresh(); }, onError: toast.error });

  if (q.isLoading) return <LoadingBlock rows={10} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data.delivery;
  const notStarted = ['AWAITING_DRIVER', 'SCHEDULED'].includes(d.status);
  const depot = { lat: Number(d.depotLat), lng: Number(d.depotLng), name: t('map.depot') };
  const routePoints: [number, number][] = d.routeGeometry ?? [[depot.lat, depot.lng], ...d.stops.map((s: any) => [s.lat, s.lng])];
  const trail = d.locationTrail.map((p: any) => [p.lat, p.lng]);
  const a = d.accountability ?? {};

  return (
    <div className="space-y-5">
      <PageHeader
        back={<Link to="/admin/deliveries" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800"><ArrowLeft className="size-4" /> {t('deld.trips')}</Link>}
        title={<span className="flex flex-wrap items-center gap-2">{d.reference} <DeliveryStatusBadge status={d.status} /></span>}
        subtitle={`${d.groupReference ? t('fix.groupRef', { ref: d.groupReference }) : t('del.singleOrder')} · ${fmtDate(d.plannedDate)}${d.plannedDeparture ? ` · ${t('driver.depart', { time: d.plannedDeparture })}` : ''}`}
        actions={
          can('dispatch.assign') && notStarted && (
            <>
              <Button icon={UserRound} variant={d.driver ? 'secondary' : 'primary'} onClick={() => setAssign(true)}>{d.driver ? t('deld.reassignDriver') : t('deld.assignDriver')}</Button>
              <Button variant="secondary" icon={RefreshCw} loading={replan.isPending} onClick={() => replan.mutate()}>{t('deld.rePlanRoute')}</Button>
              <Button variant="ghost" icon={Ban} className="text-red-600" onClick={() => setCancel(true)}>{t('deld.cancelTrip')}</Button>
            </>
          )
        }
      />
      {d.delayedReason && <Alert tone="warning" title={t('deld.behindSchedule')}>{d.delayedReason}</Alert>}
      {d.issues.filter((i: any) => !i.resolvedAt).map((i: any) => (
        <Alert key={i.id} tone="error" title={`Driver reported a ${i.category.toLowerCase()} issue · ${fmtRelative(i.createdAt)}`}>
          {i.description}
          {can('dispatch.assign') && <button className="ml-2 font-medium underline" onClick={() => setResolve(i)}>{t('deld.markResolved')}</button>}
        </Alert>
      ))}

      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="overflow-hidden xl:col-span-2">
          <MapView
            className="h-[420px]"
            depot={depot}
            markers={d.stops.map((s: any) => ({ id: s.id, lat: s.lat, lng: s.lng, label: s.sequence, color: s.status === 'DELIVERED' ? '#16a34a' : s.status === 'FAILED' ? '#dc2626' : '#0b6bcb', tooltip: <span className="text-xs"><b>{s.sequence}. {s.customerName}</b><br />{s.orderNumber} · ETA {s.plannedArrival ?? '—'}</span> }))}
            routes={[{ id: 'plan', points: routePoints, color: '#0b6bcb', dashed: d.routeSource !== 'ROAD' }, ...(trail.length > 1 ? [{ id: 'trail', points: trail, color: '#16a34a' }] : [])]}
            vehicles={d.lastLocation ? [{ id: 'v', lat: d.lastLocation.lat, lng: d.lastLocation.lng, label: d.truck.code, stale: d.lastLocation.stale, at: fmtRelative(d.lastLocation.receivedAt) }] : []}
          />
          <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-ink-100 px-4 py-2.5 text-xs text-ink-600">
            <span>{t('deld.plannedDistance')} <b>{d.routeDistanceKm ? `${Number(d.routeDistanceKm).toLocaleString()} km` : '—'}</b> ({d.routeSource === 'ROAD' ? t('fix.roadRouting') : t('fix.straightLine')})</span>
            <span>{t('deld.plannedDuration')} <b>{d.routeDurationMin ? t('fix.duration', { h: Math.floor(d.routeDurationMin / 60), m: d.routeDurationMin % 60 }) : '—'}</b></span>
            <span>{d.status === 'IN_PROGRESS' ? (d.lastLocation ? t('fix.locationShared', { time: fmtRelative(d.lastLocation.receivedAt) }) : t('deld.driverIsNotSharing')) : ''}</span>
          </div>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader title={t('deld.vehicleCrew')} icon={Truck} />
            <div className="space-y-3 p-4">
              <DL cols={1} items={[
                [t('orders.truck'), `${d.truck.code} · ${d.truck.registrationNumber} · ${(d.truck.capacityKg / 1000).toLocaleString()} t`],
                [t('del.load'), <span>{fmtKg(d.totalWeightKg)} · {d.totalQuantity} cylinders</span>],
                [t('enum.role.DRIVER'), d.driver ? <span>{d.driver.name} {d.driver.phone && <a className="ml-1 inline-flex items-center gap-1 text-brand" href={`tel:${d.driver.phone}`}><Phone className="size-3" />{d.driver.phone}</a>}</span> : t('od.notAssigned')],
              ]} />
              <div>
                <div className="mb-1 flex justify-between text-xs"><span className="text-ink-500">{t('deld.truckCapacityUsed')}</span><span className="tabular font-medium">{d.utilizationPercent}%</span></div>
                <ProgressBar value={d.utilizationPercent} tone={d.utilizationPercent > 95 ? 'amber' : 'brand'} />
              </div>
            </div>
          </Card>
          <Card>
            <CardHeader title={t('deld.accountability')} />
            <div className="p-4">
              <DL cols={1} items={[
                [t('deld.plannedBy'), `${a.created_by ?? '—'} · ${fmtDateTime(d.createdAt)}`],
                [t('deld.truckAssignedBy'), a.truck_assigned_by ?? '—'],
                [t('deld.driverAssignedBy'), a.driver_assigned_by ? `${a.driver_assigned_by} · ${fmtDateTime(d.driverAssignedAt)}` : '—'],
                [t('deld.started'), d.startedAt ? fmtDateTime(d.startedAt) : '—'],
                [t('enum.groupStatus.COMPLETED'), d.completedAt ? fmtDateTime(d.completedAt) : '—'],
              ]} />
            </div>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader title={t('deld.deliverySequence')} subtitle={t('driver.stopsDone', { done: d.completedStops, total: d.stops.length })} icon={Navigation} />
        <ol className="divide-y divide-ink-100">
          {d.stops.map((s: any) => (
            <li key={s.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
              <span className="tabular grid size-7 shrink-0 place-items-center rounded-full bg-ink-800 text-xs font-semibold text-white">{s.sequence}</span>
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium"><Link to={`/admin/orders/${s.orderId}`} className="hover:text-brand">{s.customerName}</Link> <span className="text-xs font-normal text-ink-500">· {s.orderNumber} · {fmtKg(s.weightKg)}</span></p>
                <p className="text-xs text-ink-500">{s.address}</p>
                <p className="text-xs text-ink-500">ETA {s.plannedArrival ?? '—'}{s.windowEnd && ` · window ends ${s.windowEnd}`}{s.legDistanceKm && ` · ${s.legDistanceKm} km from previous`}</p>
                {s.completedAt && (
                  <p className="mt-1 text-xs text-ink-700">
                    {s.status === 'DELIVERED' ? t('fix.deliveredTo', { time: fmtTime(s.completedAt), name: s.recipientName }) : t('fix.failedAt', { time: fmtTime(s.completedAt), reason: failureReasonLabel(s.failureReason) })}
                    {s.notes && ` · “${s.notes}”`}
                  </p>
                )}
              </div>
              <StopStatusBadge status={s.status} />
              {d.status === 'IN_PROGRESS' && ['PENDING', 'ARRIVED'].includes(s.status) && can('dispatch.override') && (
                <Button size="xs" variant="ghost" icon={XCircle} className="text-red-600" onClick={() => setRemoveStop(s)}>{t('common.remove')}</Button>
              )}
            </li>
          ))}
        </ol>
      </Card>

      <Card>
        <CardHeader title={t('drv.tripHistory')} icon={AlertTriangle} />
        <ol className="space-y-2.5 px-4 py-4 text-sm">
          {d.history.map((h: any) => (
            <li key={h.id} className="flex gap-3">
              <span className="w-36 shrink-0 text-xs text-ink-500">{fmtDateTime(h.createdAt)}</span>
              <span>
                <span className="font-medium">{h.toStatus.replace(/_/g, ' ').toLowerCase()}</span>
                {h.notes && <span className="text-ink-600"> — {h.notes}</span>}
                <span className="block text-xs text-ink-500">{h.actor ?? t('od.system')}</span>
              </span>
            </li>
          ))}
        </ol>
      </Card>

      <AssignDriverModal open={assign} onClose={() => { setAssign(false); refresh(); }} delivery={d} />
      <ConfirmDialog open={cancel} onClose={() => setCancel(false)} title={t('fix.cancelRef', { ref: d.reference })} description={t('deld.theTruckAndDriver')} reasonLabel={t('od.reason')} reasonRequired tone="danger" confirmLabel={t('deld.cancelTrip')} loading={cancelM.isPending} onConfirm={(r) => cancelM.mutate(r)} />
      <ConfirmDialog open={!!removeStop} onClose={() => setRemoveStop(null)} title={t('fix.removeStopN', { n: removeStop?.sequence })} description={t('deld.thisTripIsIn')} reasonLabel={t('od.reason')} reasonRequired tone="danger" confirmLabel={t('deld.removeStop')} loading={removeM.isPending} onConfirm={(r) => removeM.mutate({ stopId: removeStop.id, reason: r })} />
      <ConfirmDialog open={!!resolve} onClose={() => setResolve(null)} title={t('deld.resolveIssue')} description={resolve?.description} confirmLabel={t('deld.markResolved')} loading={resolveM.isPending} onConfirm={() => resolveM.mutate()}>
        <Textarea placeholder={t('deld.whatWasDone')} value={resolution} onChange={(e) => setResolution(e.target.value)} rows={3} />
      </ConfirmDialog>
    </div>
  );
}
