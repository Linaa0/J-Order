import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Camera, Check, CircleAlert, CloudUpload, LocateFixed, MapPin, Navigation, Package, Phone, Play, X } from 'lucide-react';
import { FAILURE_REASONS, FAILURE_REASON_LABELS, ISSUE_CATEGORIES } from '@jgo/shared';
import { api, ApiError, newIdempotencyKey } from '../../lib/api';
import { fmtDate, fmtKg, fmtWindow, formatMoney } from '../../lib/format';
import { outbox, useOutbox } from '../../lib/outbox';
import { MapView } from '../../components/MapView';
import { compressImage, SignaturePad } from '../../components/SignaturePad';
import { StopStatusBadge } from '../../components/status';
import { Alert, Badge, Button, Card, Checkbox, ErrorState, Field, Input, LoadingBlock, Modal, Select, Textarea, cx, useToast } from '../../components/ui';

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
      const r = await outbox.submit(`/driver/trips/${trip.id}/stops/${stop.id}/complete`, body, `${stop.customerName} — ${mode === 'DELIVERED' ? 'delivered' : 'failed'}`);
      onDone(r === 'queued');
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save');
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
      title={mode === 'DELIVERED' ? 'Confirm delivery' : 'Delivery unsuccessful'}
      description={`${stop.sequence}. ${stop.customerName} · ${stop.order.orderNumber}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant={mode === 'DELIVERED' ? 'primary' : 'danger'} size="lg" loading={busy} disabled={!canSubmit} onClick={submit}>
            {mode === 'DELIVERED' ? 'Save delivery' : 'Report failed delivery'}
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
            <Field label="Received by (name)" required><Input value={recipient} onChange={(e) => setRecipient(e.target.value)} autoComplete="off" /></Field>
            {stop.payOnDelivery && Number(stop.order.outstanding) > 0 && (
              <Field label={`Cash collected (${stop.paymentMethod})`} hint={`Balance due ${formatMoney(stop.order.outstanding)} — finance will verify it`}>
                <Input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ''))} />
              </Field>
            )}
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-ink-700">Customer signature (optional)</p>
              <SignaturePad onChange={setSignature} />
            </div>
          </>
        ) : (
          <Field label="What happened?" required>
            <Select value={reason} onChange={(e) => setReason(e.target.value)}>
              {FAILURE_REASONS.map((r) => <option key={r} value={r}>{FAILURE_REASON_LABELS[r]}</option>)}
            </Select>
          </Field>
        )}
        <div>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setPhoto(await compressImage(f)); }} />
          {photo ? (
            <div className="relative w-fit"><img src={photo} alt="Delivery" className="h-28 rounded-lg border border-ink-200" /><button aria-label="Remove photo" className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-ink-800 text-white" onClick={() => setPhoto(null)}><X className="size-3.5" /></button></div>
          ) : (
            <Button variant="secondary" icon={Camera} onClick={() => fileRef.current?.click()}>Add photo (optional)</Button>
          )}
        </div>
        <Field label="Notes" required={mode === 'FAILED' && reason === 'OTHER'}><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {mode === 'DELIVERED' && <Checkbox label={<b>The customer confirms they received the order in good condition</b>} checked={confirmed} onChange={setConfirmed} />}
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
    <Modal open onClose={onClose} title="Report a problem" description="Dispatch is alerted immediately." footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} disabled={description.trim().length < 3} onClick={async () => {
      setBusy(true);
      try {
        const r = await outbox.submit(`/driver/trips/${trip.id}/issues`, { category, description, clientMutationId: mid }, `Issue: ${category.toLowerCase()}`);
        toast.success(r === 'queued' ? 'Saved — will be sent when you are back online' : 'Dispatch has been alerted');
        onClose();
      } catch (e) { toast.error(e); } finally { setBusy(false); }
    }}>Send</Button></>}>
      <div className="space-y-3">
        <Field label="Category"><Select value={category} onChange={(e) => setCategory(e.target.value)}>{ISSUE_CATEGORIES.map((c) => <option key={c} value={c}>{c.charAt(0) + c.slice(1).toLowerCase()}</option>)}</Select></Field>
        <Field label="Describe the problem" required><Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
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
      const r = await outbox.submit(`/driver/trips/${trip.id}/start`, { latitude: pos?.latitude, longitude: pos?.longitude, clientMutationId: newIdempotencyKey() }, `Start ${trip.reference}`);
      toast.success(r === 'queued' ? 'Saved offline — will sync' : 'Trip started — customers have been notified');
      qc.invalidateQueries({ queryKey: ['driver-trip', id] });
    } catch (e) { toast.error(e); } finally { setStarting(false); }
  };
  const arrive = async (s: any) => {
    try {
      await outbox.submit(`/driver/trips/${trip.id}/stops/${s.id}/arrive`, { clientMutationId: newIdempotencyKey() }, `Arrived at ${s.customerName}`);
      qc.invalidateQueries({ queryKey: ['driver-trip', id] });
    } catch (e) { toast.error(e); }
  };

  return (
    <div className="space-y-4">
      <Link to="/driver" className="inline-flex items-center gap-1 text-sm text-ink-500"><ArrowLeft className="size-4" /> Trips</Link>
      <Card className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">{trip.reference}</h1>
            <p className="text-sm text-ink-600">{fmtDate(trip.plannedDate)}{trip.plannedDeparture && ` · depart ${trip.plannedDeparture}`}</p>
            <p className="text-sm text-ink-600">{trip.truck.registrationNumber} · {fmtKg(trip.totalWeightKg)} · {trip.totalQuantity} cylinders</p>
          </div>
          <Badge tone={trip.status === 'IN_PROGRESS' ? 'teal' : trip.status === 'COMPLETED' ? 'green' : 'blue'}>{trip.status.replace('_', ' ').toLowerCase()}</Badge>
        </div>
        <p className="mt-2 text-sm"><b>{done}</b> of {trip.stops.length} stops done</p>
        {trip.status === 'SCHEDULED' && <Button className="mt-3 w-full" size="lg" icon={Play} loading={starting} onClick={start}>Start trip</Button>}
        {trip.status === 'IN_PROGRESS' && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant={share ? 'secondary' : 'subtle'} size="sm" icon={LocateFixed} onClick={() => { const v = !share; setShare(v); localStorage.setItem('jgo.shareLocation', v ? '1' : '0'); }}>
              {share ? 'Stop sharing location' : 'Share my location with dispatch'}
            </Button>
            <span className="text-xs text-ink-500">{sharing === 'on' ? 'Sharing live location' : sharing === 'denied' ? 'Location permission denied' : sharing === 'unsupported' ? 'Location not available' : 'Location not shared'}</span>
            <Button variant="ghost" size="sm" icon={AlertTriangle} className="ml-auto text-red-600" onClick={() => setIssue(true)}>Report problem</Button>
          </div>
        )}
      </Card>

      {pending > 0 && <Alert tone="warning" title={`${pending} update(s) waiting to sync`}>They are saved on this phone and will be sent automatically when the connection returns.</Alert>}
      {failures.map((f) => (
        <Alert key={f.id} tone="error" title={`Not accepted: ${f.label}`}>{f.message} <button className="ml-1 underline" onClick={() => outbox.dismissFailure(f.id)}>Dismiss</button></Alert>
      ))}

      <MapView className="h-56 rounded-xl border border-ink-200" depot={{ lat: Number(trip.depotLat), lng: Number(trip.depotLng), name: 'Depot' }} markers={trip.stops.map((s: any) => ({ id: s.id, lat: Number(s.order.latitude), lng: Number(s.order.longitude), label: s.sequence, color: s.status === 'DELIVERED' ? '#16a34a' : s.status === 'FAILED' ? '#dc2626' : nextStop?.id === s.id ? '#e8591a' : '#0b6bcb' }))} />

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
                      {queued ? <Badge tone="amber"><CloudUpload className="size-3" />Saved, syncing</Badge> : <StopStatusBadge status={s.status} />}
                    </div>
                    <p className="text-sm text-ink-600"><MapPin className="mr-1 inline size-3.5" />{s.order.addressLine}</p>
                    {s.order.landmark && <p className="text-xs text-ink-500">{s.order.landmark}</p>}
                    <p className="mt-1 text-xs text-ink-500">ETA {s.plannedArrival ?? '—'} · window {fmtWindow(s.order.windowStart, s.order.windowEnd)} · {s.order.orderNumber}</p>
                    <p className="mt-1 flex items-center gap-1 text-sm"><Package className="size-3.5 text-ink-400" />{s.items.map((i: any) => `${i.quantity}× ${i.name}`).join(', ')}</p>
                    {s.payOnDelivery && Number(s.order.outstanding) > 0 && <p className="mt-1 text-sm font-medium text-amber-700">Collect {formatMoney(s.order.outstanding)} ({s.paymentMethod})</p>}
                    {s.order.instructions && <p className="mt-1.5 flex gap-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{s.order.instructions}</p>}
                  </div>
                </div>
                {!finished && !queued && (
                  <div className="grid grid-cols-2 gap-2 border-t border-ink-100 bg-ink-50/60 p-3 sm:grid-cols-4">
                    <a href={navUrl(Number(s.order.latitude), Number(s.order.longitude))} target="_blank" rel="noreferrer"><Button variant="secondary" className="w-full" icon={Navigation}>Navigate</Button></a>
                    <a href={`tel:${s.order.contactPhone}`}><Button variant="secondary" className="w-full" icon={Phone}>Call</Button></a>
                    {trip.status === 'IN_PROGRESS' && (
                      <>
                        {s.status === 'PENDING' ? (
                          <Button variant="subtle" className="col-span-2 sm:col-span-1" onClick={() => arrive(s)}>I've arrived</Button>
                        ) : (
                          <Button variant="danger" className="col-span-1" onClick={() => setPod({ stop: s, mode: 'FAILED' })}>Failed</Button>
                        )}
                        <Button className={s.status === 'PENDING' ? 'col-span-2 sm:col-span-1' : 'col-span-1'} icon={Check} onClick={() => setPod({ stop: s, mode: 'DELIVERED' })}>Delivered</Button>
                      </>
                    )}
                  </div>
                )}
                {finished && s.status === 'DELIVERED' && <p className="border-t border-ink-100 px-4 py-2 text-xs text-ink-600">Received by {s.recipientName}</p>}
                {finished && s.status === 'FAILED' && <p className="border-t border-ink-100 px-4 py-2 text-xs text-red-700">{FAILURE_REASON_LABELS[s.failureReason as keyof typeof FAILURE_REASON_LABELS]}</p>}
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
            toast.success(queued ? 'Saved on this phone — will sync when online' : pod.mode === 'DELIVERED' ? 'Delivery recorded' : 'Failed delivery reported to dispatch');
            qc.invalidateQueries({ queryKey: ['driver-trip', id] });
            qc.invalidateQueries({ queryKey: ['driver-trips'] });
          }}
        />
      )}
      {issue && <IssueModal trip={trip} onClose={() => setIssue(false)} />}
    </div>
  );
}
