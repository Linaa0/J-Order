import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Ban, Navigation, Phone, RefreshCw, Truck, UserRound, XCircle } from 'lucide-react';
import { FAILURE_REASON_LABELS } from '@jgo/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate, fmtDateTime, fmtKg, fmtRelative, fmtTime } from '../../lib/format';
import { MapView } from '../../components/MapView';
import { AssignDriverModal } from '../../components/dispatch';
import { DeliveryStatusBadge, StopStatusBadge } from '../../components/status';
import { Alert, Button, Card, CardHeader, ConfirmDialog, DL, ErrorState, LoadingBlock, PageHeader, ProgressBar, Textarea, useToast } from '../../components/ui';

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
  const replan = useMutation({ mutationFn: () => api.post(`/admin/dispatch/deliveries/${id}/replan`, {}), onSuccess: (r: any) => { toast.success(r.note ?? 'Route re-planned'); refresh(); }, onError: toast.error });
  const cancelM = useMutation({ mutationFn: (reason: string) => api.post(`/admin/dispatch/deliveries/${id}/cancel`, { reason }), onSuccess: () => { toast.success('Trip cancelled — orders returned to dispatch'); setCancel(false); refresh(); }, onError: toast.error });
  const removeM = useMutation({ mutationFn: ({ stopId, reason }: { stopId: number; reason: string }) => api.post(`/admin/dispatch/deliveries/${id}/stops/${stopId}/remove`, { reason }), onSuccess: () => { toast.success('Stop removed; order marked failed for rescheduling'); setRemoveStop(null); refresh(); }, onError: toast.error });
  const resolveM = useMutation({ mutationFn: () => api.post(`/admin/dispatch/issues/${resolve.id}/resolve`, { resolution }), onSuccess: () => { toast.success('Issue resolved'); setResolve(null); setResolution(''); refresh(); }, onError: toast.error });

  if (q.isLoading) return <LoadingBlock rows={10} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data.delivery;
  const notStarted = ['AWAITING_DRIVER', 'SCHEDULED'].includes(d.status);
  const depot = { lat: Number(d.depotLat), lng: Number(d.depotLng), name: 'Depot' };
  const routePoints: [number, number][] = d.routeGeometry ?? [[depot.lat, depot.lng], ...d.stops.map((s: any) => [s.lat, s.lng])];
  const trail = d.locationTrail.map((p: any) => [p.lat, p.lng]);
  const a = d.accountability ?? {};

  return (
    <div className="space-y-5">
      <PageHeader
        back={<Link to="/admin/deliveries" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800"><ArrowLeft className="size-4" /> Trips</Link>}
        title={<span className="flex flex-wrap items-center gap-2">{d.reference} <DeliveryStatusBadge status={d.status} /></span>}
        subtitle={`${d.groupReference ? `Group ${d.groupReference}` : 'Single order'} · ${fmtDate(d.plannedDate)}${d.plannedDeparture ? ` · departs ${d.plannedDeparture}` : ''}`}
        actions={
          can('dispatch.assign') && notStarted && (
            <>
              <Button icon={UserRound} variant={d.driver ? 'secondary' : 'primary'} onClick={() => setAssign(true)}>{d.driver ? 'Reassign driver' : 'Assign driver'}</Button>
              <Button variant="secondary" icon={RefreshCw} loading={replan.isPending} onClick={() => replan.mutate()}>Re-plan route</Button>
              <Button variant="ghost" icon={Ban} className="text-red-600" onClick={() => setCancel(true)}>Cancel trip</Button>
            </>
          )
        }
      />
      {d.delayedReason && <Alert tone="warning" title="Behind schedule">{d.delayedReason}</Alert>}
      {d.issues.filter((i: any) => !i.resolvedAt).map((i: any) => (
        <Alert key={i.id} tone="error" title={`Driver reported a ${i.category.toLowerCase()} issue · ${fmtRelative(i.createdAt)}`}>
          {i.description}
          {can('dispatch.assign') && <button className="ml-2 font-medium underline" onClick={() => setResolve(i)}>Mark resolved</button>}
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
            <span>Planned distance: <b>{d.routeDistanceKm ? `${Number(d.routeDistanceKm).toLocaleString()} km` : '—'}</b> ({d.routeSource === 'ROAD' ? 'road routing' : 'straight-line estimate'})</span>
            <span>Planned duration: <b>{d.routeDurationMin ? `${Math.floor(d.routeDurationMin / 60)} h ${d.routeDurationMin % 60} min` : '—'}</b></span>
            <span>{d.status === 'IN_PROGRESS' ? (d.lastLocation ? `Driver location shared ${fmtRelative(d.lastLocation.receivedAt)}` : 'Driver is not sharing live location') : ''}</span>
          </div>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader title="Vehicle & crew" icon={Truck} />
            <div className="space-y-3 p-4">
              <DL cols={1} items={[
                ['Truck', `${d.truck.code} · ${d.truck.registrationNumber} · ${(d.truck.capacityKg / 1000).toLocaleString()} t`],
                ['Load', <span>{fmtKg(d.totalWeightKg)} · {d.totalQuantity} cylinders</span>],
                ['Driver', d.driver ? <span>{d.driver.name} {d.driver.phone && <a className="ml-1 inline-flex items-center gap-1 text-brand" href={`tel:${d.driver.phone}`}><Phone className="size-3" />{d.driver.phone}</a>}</span> : 'Not assigned'],
              ]} />
              <div>
                <div className="mb-1 flex justify-between text-xs"><span className="text-ink-500">Truck capacity used</span><span className="tabular font-medium">{d.utilizationPercent}%</span></div>
                <ProgressBar value={d.utilizationPercent} tone={d.utilizationPercent > 95 ? 'amber' : 'brand'} />
              </div>
            </div>
          </Card>
          <Card>
            <CardHeader title="Accountability" />
            <div className="p-4">
              <DL cols={1} items={[
                ['Planned by', `${a.created_by ?? '—'} · ${fmtDateTime(d.createdAt)}`],
                ['Truck assigned by', a.truck_assigned_by ?? '—'],
                ['Driver assigned by', a.driver_assigned_by ? `${a.driver_assigned_by} · ${fmtDateTime(d.driverAssignedAt)}` : '—'],
                ['Started', d.startedAt ? fmtDateTime(d.startedAt) : '—'],
                ['Completed', d.completedAt ? fmtDateTime(d.completedAt) : '—'],
              ]} />
            </div>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader title="Delivery sequence" subtitle={`${d.completedStops} of ${d.stops.length} stops completed`} icon={Navigation} />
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
                    {s.status === 'DELIVERED' ? `Delivered ${fmtTime(s.completedAt)} to ${s.recipientName}` : `Failed ${fmtTime(s.completedAt)} — ${FAILURE_REASON_LABELS[s.failureReason as keyof typeof FAILURE_REASON_LABELS] ?? s.failureReason}`}
                    {s.notes && ` · “${s.notes}”`}
                  </p>
                )}
              </div>
              <StopStatusBadge status={s.status} />
              {d.status === 'IN_PROGRESS' && ['PENDING', 'ARRIVED'].includes(s.status) && can('dispatch.override') && (
                <Button size="xs" variant="ghost" icon={XCircle} className="text-red-600" onClick={() => setRemoveStop(s)}>Remove</Button>
              )}
            </li>
          ))}
        </ol>
      </Card>

      <Card>
        <CardHeader title="Trip history" icon={AlertTriangle} />
        <ol className="space-y-2.5 px-4 py-4 text-sm">
          {d.history.map((h: any) => (
            <li key={h.id} className="flex gap-3">
              <span className="w-36 shrink-0 text-xs text-ink-500">{fmtDateTime(h.createdAt)}</span>
              <span>
                <span className="font-medium">{h.toStatus.replace(/_/g, ' ').toLowerCase()}</span>
                {h.notes && <span className="text-ink-600"> — {h.notes}</span>}
                <span className="block text-xs text-ink-500">{h.actor ?? 'System'}</span>
              </span>
            </li>
          ))}
        </ol>
      </Card>

      <AssignDriverModal open={assign} onClose={() => { setAssign(false); refresh(); }} delivery={d} />
      <ConfirmDialog open={cancel} onClose={() => setCancel(false)} title={`Cancel ${d.reference}?`} description="The truck and driver are released and all orders go back to Ready for dispatch (the group stays confirmed)." reasonLabel="Reason" reasonRequired tone="danger" confirmLabel="Cancel trip" loading={cancelM.isPending} onConfirm={(r) => cancelM.mutate(r)} />
      <ConfirmDialog open={!!removeStop} onClose={() => setRemoveStop(null)} title={`Remove stop ${removeStop?.sequence}?`} description="This trip is in progress. The order will be marked Failed Delivery so it can be rescheduled. This override is audited." reasonLabel="Reason" reasonRequired tone="danger" confirmLabel="Remove stop" loading={removeM.isPending} onConfirm={(r) => removeM.mutate({ stopId: removeStop.id, reason: r })} />
      <ConfirmDialog open={!!resolve} onClose={() => setResolve(null)} title="Resolve issue" description={resolve?.description} confirmLabel="Mark resolved" loading={resolveM.isPending} onConfirm={() => resolveM.mutate()}>
        <Textarea placeholder="What was done?" value={resolution} onChange={(e) => setResolution(e.target.value)} rows={3} />
      </ConfirmDialog>
    </div>
  );
}
