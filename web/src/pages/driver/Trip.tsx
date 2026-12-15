import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Camera, Check, CircleAlert, CloudUpload, LocateFixed, MapPin, MessageCircle, Navigation, Package, Phone, Play, X } from 'lucide-react';
import { FAILURE_REASONS, ISSUE_CATEGORIES, whatsappLink } from '@jgo/shared';
import { deliveryStatusLabel, failureReasonLabel, issueCategoryLabel } from '../../lib/labels';
import { api, ApiError, newIdempotencyKey } from '../../lib/api';
import { fmtDate, fmtKg, fmtWindow, formatMoney } from '../../lib/format';
import { outbox, useOutbox } from '../../lib/outbox';
import { MapView } from '../../components/MapView';
import { compressImage, SignaturePad } from '../../components/SignaturePad';
import { StopStatusBadge } from '../../components/status';
import { Alert, Badge, Button, Card, Checkbox, ErrorState, Field, Input, LoadingBlock, Modal, Select, Textarea, cx, useToast } from '../../components/ui';
import { t, errorMessage } from '../../i18n';

const navUrl = (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;

function currentPosition(): Promise<{ latitude: number; longitude: number } | null> {
  return new Promise((res) => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition((p) => res({ latitude: p.coords.latitude, longitude: p.coords.longitude }), () => res(null), { timeout: 5000, maximumAge: 60_000 });
  });
}

function PodModal({ trip, stop, mode, onClose, onDone }: { trip: any; stop: any; mode: 'DELIVERED' | 'FAILED'; onClose: () => void; onDone: (queued: boolean) => void }) {
  const toast = useToast();
  const [recipient, setRecipient] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [cash, setCash] = useState(stop.payOnDelivery && Number(stop.order.outstanding) > 0 ? stop.order.outstanding : '');
  const [reason, setReason] = useState<string>('CUSTOMER_UNAVAILABLE');
  const [busy, setBusy] = useState(false);
  const [mutationId] = useState(newIdempotencyKey);
  const fileRef = useRef<HTMLInputElement>(null);

  const submit = async () => {
    setBusy(true);
    try {
      const pos = await currentPosition();
      const body =
        mode === 'DELIVERED'
          ? { outcome: 'DELIVERED', recipientName: recipient, customerConfirmed: confirmed, signatureDataUrl: signature, photoDataUrl: photo, notes: notes || null, cashCollected: cash || null, latitude: pos?.latitude ?? null, longitude: pos?.longitude ?? null, deviceRecordedAt: new Date().toISOString(), clientMutationId: mutationId }
          : { outcome: 'FAILED', failureReason: reason, notes: notes || null, photoDataUrl: photo, latitude: pos?.latitude ?? null, longitude: pos?.longitude ?? null, deviceRecordedAt: new Date().toISOString(), clientMutationId: mutationId };
      const r = await outbox.submit(`/driver/trips/${trip.id}/stops/${stop.id}/complete`, body, `${stop.customerName} — ${mode === 'DELIVERED' ? t('driver.delivered') : t('driver.failed')}`);
      onDone(r === 'queued');
    } catch (e) {
      toast.error(e instanceof ApiError ? errorMessage(e) : t('driver.couldNotSave'));
    } finally {
      setBusy(false);
    }
  };
  const canSubmit = mode === 'DELIVERED' ? recipient.trim().length >= 2 && confirmed : !!reason && (reason !== 'OTHER' || notes.trim().length >= 3);

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={mode === 'DELIVERED' ? t('driver.confirmDelivery') : t('driver.deliveryUnsuccessful')}
      description={`${stop.sequence}. ${stop.customerName} · ${stop.order.orderNumber}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant={mode === 'DELIVERED' ? 'primary' : 'danger'} size="lg" loading={busy} disabled={!canSubmit} onClick={submit}>
            {mode === 'DELIVERED' ? t('driver.saveDelivery') : t('driver.reportFailed')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {mode === 'DELIVERED' ? (
          <>
            <ul className="rounded-lg bg-ink-50 p-3 text-sm">
              {stop.items.map((i: any) => <li key={i.name}><b>{i.quantity}×</b> {i.name}</li>)}
            </ul>
            <Field label={t('driver.receivedBy')} required><Input value={recipient} onChange={(e) => setRecipient(e.target.value)} autoComplete="off" /></Field>
            {stop.payOnDelivery && Number(stop.order.outstanding) > 0 && (
              <Field label={t('driver.cashCollected', { method: stop.paymentMethod })} hint={t('driver.balanceDue', { amount: formatMoney(stop.order.outstanding) })}>
                <Input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ''))} />
              </Field>
            )}
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-ink-700">{t('driver.signatureOptional')}</p>
              <SignaturePad onChange={setSignature} />
            </div>
          </>
        ) : (
          <Field label={t('driver.whatHappened')} required>
            <Select value={reason} onChange={(e) => setReason(e.target.value)}>
              {FAILURE_REASONS.map((r) => <option key={r} value={r}>{failureReasonLabel(r)}</option>)}
            </Select>
          </Field>
        )}
        <div>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setPhoto(await compressImage(f)); }} />
          {photo ? (
            <div className="relative w-fit"><img src={photo} alt={t('driver.photo')} className="h-28 rounded-lg border border-ink-200" /><button aria-label={t('driver.removePhoto')} className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-ink-800 text-white" onClick={() => setPhoto(null)}><X className="size-3.5" /></button></div>
          ) : (
            <Button variant="secondary" icon={Camera} onClick={() => fileRef.current?.click()}>{t('driver.addPhoto')}</Button>
          )}
        </div>
        <Field label={t('driver.notes')} required={mode === 'FAILED' && reason === 'OTHER'}><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {mode === 'DELIVERED' && <Checkbox label={<b>{t('driver.customerConfirms')}</b>} checked={confirmed} onChange={setConfirmed} />}
      </div>
    </Modal>
  );
}

function IssueModal({ trip, onClose }: { trip: any; onClose: () => void }) {
  const toast = useToast();
  const [category, setCategory] = useState('VEHICLE');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [mid] = useState(newIdempotencyKey);
  return (
    <Modal open onClose={onClose} title={t('driver.reportProblem')} description={t('driver.dispatchAlerted')} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button variant="danger" loading={busy} disabled={description.trim().length < 3} onClick={async () => {
      setBusy(true);
      try {
        const r = await outbox.submit(`/driver/trips/${trip.id}/issues`, { category, description, clientMutationId: mid }, t('driver.issueLabel', { category: issueCategoryLabel(category) }));
        toast.success(r === 'queued' ? t('driver.savedOffline') : t('driver.dispatchAlertedShort'));
        onClose();
      } catch (e) { toast.error(e); } finally { setBusy(false); }
    }}>{t('driver.send')}</Button></>}>
      <div className="space-y-3">
        <Field label={t('driver.category')}><Select value={category} onChange={(e) => setCategory(e.target.value)}>{ISSUE_CATEGORIES.map((c) => <option key={c} value={c}>{issueCategoryLabel(c)}</option>)}</Select></Field>
        <Field label={t('driver.describeProblem')} required><Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

/** Shares this phone's real GPS position with dispatch while the trip is in progress (opt-in). */
function useLocationSharing(enabled: boolean) {
  const [state, setState] = useState<'off' | 'on' | 'denied' | 'unsupported'>('off');
  const last = useRef(0);
  useEffect(() => {
    if (!enabled) return setState('off');
    if (!navigator.geolocation) return setState('unsupported');
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setState('on');
        if (Date.now() - last.current < 30_000 || !navigator.onLine) return;
        last.current = Date.now();
        api.post('/driver/location', { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: p.coords.accuracy, recordedAt: new Date(p.timestamp).toISOString() }).catch(() => undefined);
      },
      () => setState('denied'),
      { enableHighAccuracy: true, maximumAge: 15_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [enabled]);
  return state;
}

export default function DriverTrip() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const { pending, failures } = useOutbox();
  const [pod, setPod] = useState<{ stop: any; mode: 'DELIVERED' | 'FAILED' } | null>(null);
  const [issue, setIssue] = useState(false);
  const [starting, setStarting] = useState(false);
  const [share, setShare] = useState(() => localStorage.getItem('jgo.shareLocation') === '1');
  const cacheKey = `jgo.trip.${id}`;
  const q = useQuery({
    queryKey: ['driver-trip', id],
    queryFn: async () => {
      const r = await api.get(`/driver/trips/${id}`);
      try { localStorage.setItem(cacheKey, JSON.stringify(r)); } catch { /* ignore */ }
      return r;
    },
    initialData: () => { try { return JSON.parse(localStorage.getItem(cacheKey) ?? 'null') ?? undefined; } catch { return undefined; } },
    initialDataUpdatedAt: 0,
    refetchInterval: 45_000,
  });
  useEffect(() => {
    const onSync = () => qc.invalidateQueries({ queryKey: ['driver-trip', id] });
    window.addEventListener('jgo:outbox-synced', onSync);
    return () => window.removeEventListener('jgo:outbox-synced', onSync);
  }, [id, qc]);
  const trip = q.data?.trip;
  const sharing = useLocationSharing(share && trip?.status === 'IN_PROGRESS');
  if (q.isLoading) return <LoadingBlock />;
  if (!trip) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const queuedFor = (stopId: number) => outbox.pendingFor(`/driver/trips/${trip.id}/stops/${stopId}/complete`).length > 0;
  const nextStop = trip.stops.find((s: any) => ['PENDING', 'ARRIVED'].includes(s.status) && !queuedFor(s.id));
  const done = trip.stops.filter((s: any) => ['DELIVERED', 'FAILED'].includes(s.status)).length;

  const start = async () => {
    setStarting(true);
    try {
      const pos = await currentPosition();
      const r = await outbox.submit(`/driver/trips/${trip.id}/start`, { latitude: pos?.latitude, longitude: pos?.longitude, clientMutationId: newIdempotencyKey() }, t('driver.startLabel', { ref: trip.reference }));
      toast.success(r === 'queued' ? t('driver.savedOffline') : t('driver.tripStarted'));
      qc.invalidateQueries({ queryKey: ['driver-trip', id] });
    } catch (e) { toast.error(e); } finally { setStarting(false); }
  };
  const arrive = async (s: any) => {
    try {
      await outbox.submit(`/driver/trips/${trip.id}/stops/${s.id}/arrive`, { clientMutationId: newIdempotencyKey() }, t('driver.arrivedAt', { name: s.customerName }));
      qc.invalidateQueries({ queryKey: ['driver-trip', id] });
    } catch (e) { toast.error(e); }
  };

  return (
    <div className="space-y-4">
      <Link to="/driver" className="inline-flex items-center gap-1 text-sm text-ink-500"><ArrowLeft className="size-4" /> {t('driver.myTrips')}</Link>
      <Card className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">{trip.reference}</h1>
            <p className="text-sm text-ink-600">{fmtDate(trip.plannedDate)}{trip.plannedDeparture && ` · ${t('driver.depart', { time: trip.plannedDeparture })}`}</p>
            <p className="text-sm text-ink-600">{trip.truck.registrationNumber} · {fmtKg(trip.totalWeightKg)} · {t('driver.cylinders', { n: trip.totalQuantity })}</p>
          </div>
          <Badge tone={trip.status === 'IN_PROGRESS' ? 'teal' : trip.status === 'COMPLETED' ? 'green' : 'blue'}>{deliveryStatusLabel(trip.status)}</Badge>
        </div>
        <p className="mt-2 text-sm">{t('driver.stopsDone', { done, total: trip.stops.length })}</p>
        {trip.status === 'SCHEDULED' && <Button className="mt-3 w-full" size="lg" icon={Play} loading={starting} onClick={start}>{t('driver.startTrip')}</Button>}
        {trip.status === 'IN_PROGRESS' && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant={share ? 'secondary' : 'subtle'} size="sm" icon={LocateFixed} onClick={() => { const v = !share; setShare(v); localStorage.setItem('jgo.shareLocation', v ? '1' : '0'); }}>
              {share ? t('driver.stopSharing') : t('driver.shareLocation')}
            </Button>
            <span className="text-xs text-ink-500">{sharing === 'on' ? t('driver.sharingOn') : sharing === 'denied' ? t('driver.sharingDenied') : sharing === 'unsupported' ? t('driver.sharingUnsupported') : t('driver.sharingOff')}</span>
            <Button variant="ghost" size="sm" icon={AlertTriangle} className="ml-auto text-red-600" onClick={() => setIssue(true)}>{t('driver.reportProblem')}</Button>
          </div>
        )}
      </Card>

      {pending > 0 && <Alert tone="warning" title={t('driver.waitingToSync', { n: pending })}>{t('driver.waitingToSyncBody')}</Alert>}
      {failures.map((f) => (
        <Alert key={f.id} tone="error" title={t('driver.notAccepted', { label: f.label })}>{f.message} <button className="ml-1 underline" onClick={() => outbox.dismissFailure(f.id)}>{t('driver.dismiss')}</button></Alert>
      ))}

      <MapView className="h-56 rounded-xl border border-ink-200" depot={{ lat: Number(trip.depotLat), lng: Number(trip.depotLng), name: t('map.depot') }} markers={trip.stops.map((s: any) => ({ id: s.id, lat: Number(s.order.latitude), lng: Number(s.order.longitude), label: s.sequence, color: s.status === 'DELIVERED' ? '#16a34a' : s.status === 'FAILED' ? '#dc2626' : nextStop?.id === s.id ? '#e8591a' : '#0b6bcb' }))} />

      <ol className="space-y-3">
        {trip.stops.map((s: any) => {
          const isNext = nextStop?.id === s.id && trip.status === 'IN_PROGRESS';
          const queued = queuedFor(s.id);
          const finished = ['DELIVERED', 'FAILED'].includes(s.status);
          return (
            <li key={s.id}>
              <Card className={cx('overflow-hidden', isNext && 'ring-2 ring-accent', finished && 'opacity-75')}>
                <div className="flex items-start gap-3 p-4">
                  <span className={cx('tabular grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold text-white', s.status === 'DELIVERED' ? 'bg-emerald-600' : s.status === 'FAILED' ? 'bg-red-600' : isNext ? 'bg-accent' : 'bg-ink-700')}>
                    {s.status === 'DELIVERED' ? <Check className="size-4" /> : s.status === 'FAILED' ? <X className="size-4" /> : s.sequence}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">{s.customerName}</p>
                      {queued ? <Badge tone="amber"><CloudUpload className="size-3" />{t('driver.savedSyncing')}</Badge> : <StopStatusBadge status={s.status} />}
                    </div>
                    <p className="text-sm text-ink-600"><MapPin className="mr-1 inline size-3.5" />{s.order.addressLine}</p>
                    {s.order.landmark && <p className="text-xs text-ink-500">{s.order.landmark}</p>}
                    <p className="mt-1 text-xs text-ink-500">{t('driver.eta', { time: s.plannedArrival ?? '—', window: fmtWindow(s.order.windowStart, s.order.windowEnd) })} · {s.order.orderNumber}</p>
                    <p className="mt-1 flex items-center gap-1 text-sm"><Package className="size-3.5 text-ink-400" />{s.items.map((i: any) => `${i.quantity}× ${i.name}`).join(', ')}</p>
                    {s.payOnDelivery && Number(s.order.outstanding) > 0 && <p className="mt-1 text-sm font-medium text-amber-700">{t('driver.collect', { amount: formatMoney(s.order.outstanding), method: s.paymentMethod })}</p>}
                    {s.order.instructions && <p className="mt-1.5 flex gap-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{s.order.instructions}</p>}
                  </div>
                </div>
                {!finished && !queued && (
                  <div className="grid grid-cols-2 gap-2 border-t border-ink-100 bg-ink-50/60 p-3 sm:grid-cols-4">
                    <a href={navUrl(Number(s.order.latitude), Number(s.order.longitude))} target="_blank" rel="noreferrer"><Button variant="secondary" className="w-full" icon={Navigation}>{t('driver.navigate')}</Button></a>
                    <a href={`tel:${s.order.contactPhone}`}><Button variant="secondary" className="w-full" icon={Phone}>{t('driver.call')}</Button></a>
                    {whatsappLink(s.order.contactPhone) && (
                      <a href={whatsappLink(s.order.contactPhone, t('driver.whatsappOnTheWay', { name: s.customerName, order: s.order.orderNumber }))!} target="_blank" rel="noopener noreferrer" className="col-span-2 sm:col-span-4">
                        <Button variant="secondary" className="w-full text-[#128C4A]" icon={MessageCircle}>{t('driver.whatsappCustomer')}</Button>
                      </a>
                    )}
                    {trip.status === 'IN_PROGRESS' && (
                      <>
                        {s.status === 'PENDING' ? (
                          <Button variant="subtle" className="col-span-2 sm:col-span-1" onClick={() => arrive(s)}>{t('driver.arrived')}</Button>
                        ) : (
                          <Button variant="danger" className="col-span-1" onClick={() => setPod({ stop: s, mode: 'FAILED' })}>{t('driver.failedBtn')}</Button>
                        )}
                        <Button className={s.status === 'PENDING' ? 'col-span-2 sm:col-span-1' : 'col-span-1'} icon={Check} onClick={() => setPod({ stop: s, mode: 'DELIVERED' })}>{t('driver.deliveredBtn')}</Button>
                      </>
                    )}
                  </div>
                )}
                {finished && s.status === 'DELIVERED' && <p className="border-t border-ink-100 px-4 py-2 text-xs text-ink-600">{t('orders.receivedBy', { name: s.recipientName })}</p>}
                {finished && s.status === 'FAILED' && <p className="border-t border-ink-100 px-4 py-2 text-xs text-red-700">{failureReasonLabel(s.failureReason)}</p>}
              </Card>
            </li>
          );
        })}
      </ol>

      {pod && (
        <PodModal
          trip={trip}
          stop={pod.stop}
          mode={pod.mode}
          onClose={() => setPod(null)}
          onDone={(queued) => {
            setPod(null);
            toast.success(queued ? t('driver.savedOffline') : pod.mode === 'DELIVERED' ? t('driver.deliveryRecorded') : t('driver.failedReported'));
            qc.invalidateQueries({ queryKey: ['driver-trip', id] });
            qc.invalidateQueries({ queryKey: ['driver-trips'] });
          }}
        />
      )}
      {issue && <IssueModal trip={trip} onClose={() => setIssue(false)} />}
    </div>
  );
}
