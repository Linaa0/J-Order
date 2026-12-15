import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Truck, UserRound } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { fmtDate, fmtKg, kigaliToday } from '../lib/format';
import { Alert, Badge, Button, Field, Input, Modal, ProgressBar, Select, cx, useToast } from './ui';
import { t } from '../i18n';
const tr = t;

/**
 * Runs a mutation that the server may answer with 409 *_WARNINGS. The user is
 * shown the warnings and can deliberately proceed (acknowledgeWarnings: true).
 */
export function useAckMutation<T extends Record<string, unknown>>(fn: (body: T) => Promise<unknown>, onSuccess: () => void) {
  const toast = useToast();
  const [warnings, setWarnings] = useState<{ body: T; messages: string[] } | null>(null);
  const m = useMutation({
    mutationFn: fn,
    onSuccess: () => {
      setWarnings(null);
      onSuccess();
    },
    onError: (e: unknown, body: T) => {
      if (e instanceof ApiError && e.status === 409 && /WARNINGS$/.test(e.code)) {
        setWarnings({ body, messages: (e.details?.warnings ?? []).map((w: any) => w.message) });
      } else toast.error(e);
    },
  });
  const dialog = (
    <Modal
      open={!!warnings}
      onClose={() => setWarnings(null)}
      title={t('dspc.pleaseReviewBeforeContinuing')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => setWarnings(null)}>
            {t('dspc.goBack')}
          </Button>
          <Button variant="accent" loading={m.isPending} onClick={() => warnings && m.mutate({ ...warnings.body, acknowledgeWarnings: true })}>
            {t('dspc.proceedAnyway')}
          </Button>
        </>
      }
    >
      <ul className="space-y-2">
        {warnings?.messages.map((w) => (
          <li key={w} className="flex gap-2 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" /> {w}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-ink-500">{t('dspc.yourDecisionIsRecorded')}</p>
    </Modal>
  );
  return { mutate: (b: T) => m.mutate(b), isPending: m.isPending, dialog };
}

interface TruckOption {
  id: number;
  code: string;
  registrationNumber: string;
  capacityKg: number;
  usableCapacityKg: number;
  remainingKg: number;
  utilizationPercent: number;
  available: boolean;
  fits: boolean;
  reasons: string[];
  warnings: string[];
  defaultDriverId: number | null;
}

/** Truck allocation + driver + schedule for a group or a single order. */
export function PlanTripModal({
  open,
  onClose,
  target,
}: {
  open: boolean;
  onClose: () => void;
  target: { groupId?: number; orderId?: number; label: string; weightKg: string; stops: number; plannedDate?: string | null; allReady?: boolean } | null;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [truckId, setTruckId] = useState<number | null>(null);
  const [driverId, setDriverId] = useState<string>('');
  const [date, setDate] = useState(kigaliToday());
  const [departure, setDeparture] = useState('');
  const opts = useQuery({ queryKey: ['truck-options', target?.weightKg], queryFn: () => api.get<{ recommendedTruckId: number | null; trucks: TruckOption[] }>(`/admin/dispatch/truck-options?weightKg=${target!.weightKg}`), enabled: open && !!target });
  const drivers = useQuery({ queryKey: ['eligible-drivers', date], queryFn: () => api.get(`/admin/dispatch/eligible-drivers?date=${date}`), enabled: open });
  const settings = useQuery({ queryKey: ['dispatch-board'], queryFn: () => api.get('/admin/dispatch/board'), enabled: false });

  useEffect(() => {
    if (!open || !target) return;
    setDate(target.plannedDate && target.plannedDate >= kigaliToday() ? target.plannedDate : kigaliToday());
    setDriverId('');
    setDeparture(settings.data?.settings?.dispatch?.defaultDepartureTime ?? '');
  }, [open, target]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (opts.data) {
      setTruckId(opts.data.recommendedTruckId);
      const rec = opts.data.trucks.find((t) => t.id === opts.data!.recommendedTruckId);
      if (rec?.defaultDriverId) setDriverId(String(rec.defaultDriverId));
    }
  }, [opts.data]);

  const plan = useAckMutation(
    (body: Record<string, unknown>) => api.post('/admin/dispatch/deliveries', body),
    () => {
      toast.success(t('dspc.tripPlannedCustomersHave'));
      qc.invalidateQueries({ predicate: (q) => ['dispatch-board', 'groups', 'deliveries', 'admin-orders'].includes(String(q.queryKey[0])) });
      onClose();
    },
  );
  if (!target) return null;
  const selected = opts.data?.trucks.find((t) => t.id === truckId);
  const eligibleDrivers = (drivers.data?.drivers ?? []).filter((d: any) => d.eligible);

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="lg"
        title={`Plan delivery · ${target.label}`}
        description={`${target.stops} stop(s) · total load ${fmtKg(target.weightKg)}. Capacity is a hard limit; only available trucks can be selected.`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="accent"
              icon={Truck}
              loading={plan.isPending}
              disabled={!truckId || !selected?.available || !selected?.fits || target.allReady === false}
              onClick={() => plan.mutate({ groupId: target.groupId ?? null, orderId: target.orderId ?? null, truckId, driverId: driverId ? Number(driverId) : null, plannedDate: date, departureTime: departure || null })}
            >
              {driverId ? t('dspc.scheduleTrip') : t('dspc.assignTruckDriverLater')}
            </Button>
          </>
        }
      >
        {target.allReady === false && (
          <Alert tone="warning" className="mb-4" title={t('dspc.someOrdersAreNot')}>
            {t('dspc.everyOrderMustBe')}
          </Alert>
        )}
        <p className="mb-2 text-xs font-semibold tracking-wide text-ink-500 uppercase">1 · Truck</p>
        <div className="space-y-2">
          {opts.isLoading && <p className="text-sm text-ink-500">{t('dspc.evaluatingFleet')}</p>}
          {opts.data?.trucks.map((t) => {
            const usable = t.available && t.fits;
            const rec = t.id === opts.data!.recommendedTruckId;
            return (
              <button
                key={t.id}
                disabled={!usable}
                onClick={() => {
                  setTruckId(t.id);
                  if (t.defaultDriverId && !driverId) setDriverId(String(t.defaultDriverId));
                }}
                className={cx(
                  'focus-ring w-full rounded-xl border p-3 text-left transition disabled:cursor-not-allowed',
                  truckId === t.id ? 'border-brand bg-brand/5 ring-1 ring-brand' : usable ? 'border-ink-200 hover:border-ink-300' : 'border-ink-100 bg-ink-50 opacity-70',
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Truck className="size-4 text-ink-500" />
                  <span className="font-medium">{t.code}</span>
                  <span className="text-sm text-ink-500">{t.registrationNumber}</span>
                  <Badge tone="gray" dot={false}>{(t.capacityKg / 1000).toLocaleString()} t</Badge>
                  {rec && <Badge tone="green">{tr('dspc.recommendedSmallestThatFits')}</Badge>}
                  {!t.available && <Badge tone="red">{tr('dspc.unavailable')}</Badge>}
                  {t.available && !t.fits && <Badge tone="red">{tr('dspc.overCapacity')}</Badge>}
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <ProgressBar value={t.utilizationPercent} tone={!t.fits ? 'red' : t.utilizationPercent > 90 ? 'amber' : 'green'} />
                  <span className="tabular w-40 shrink-0 text-right text-xs text-ink-600">
                    {t.fits ? tr('dspc.spare', { pct: t.utilizationPercent, kg: fmtKg(t.remainingKg) }) : tr('dspc.over', { kg: fmtKg(Math.abs(t.remainingKg)) })}
                  </span>
                </div>
                {[...t.reasons, ...t.warnings].length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 text-xs">
                    {t.reasons.map((r) => (
                      <li key={r} className="text-red-700">{r}</li>
                    ))}
                    {t.warnings.map((r) => (
                      <li key={r} className="text-amber-700">{r}</li>
                    ))}
                  </ul>
                )}
              </button>
            );
          })}
          {opts.data && !opts.data.recommendedTruckId && (
            <Alert tone="error" title={t('dspc.noAvailableTruckCan')}>
              {t('dspc.splitTheGroupWait')}
            </Alert>
          )}
        </div>

        <p className="mt-5 mb-2 text-xs font-semibold tracking-wide text-ink-500 uppercase">2 · Driver & schedule</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('enum.role.DRIVER')} hint={eligibleDrivers.length ? t('dspc.onlyAvailableDriversWith') : t('dspc.noDriverIsCurrently')} className="sm:col-span-3">
            <Select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
              <option value="">{t('dspc.assignLater')}</option>
              {eligibleDrivers.map((d: any) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.phone}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('no.deliveryDate')}>
            <Input type="date" min={kigaliToday()} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label={t('dspc.departureTime')} hint={t('set.usedForArrivalEstimates')}>
            <Input type="time" value={departure} onChange={(e) => setDeparture(e.target.value)} />
          </Field>
          <div className="flex items-end pb-1 text-xs text-ink-500">{date !== kigaliToday() && `Planned for ${fmtDate(date)}`}</div>
        </div>
      </Modal>
      {plan.dialog}
    </>
  );
}

export function AssignDriverModal({ open, onClose, delivery }: { open: boolean; onClose: () => void; delivery: { id: number; reference: string; plannedDate: string; driver?: { id: number } | null } | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [driverId, setDriverId] = useState('');
  const drivers = useQuery({ queryKey: ['eligible-drivers', delivery?.plannedDate], queryFn: () => api.get(`/admin/dispatch/eligible-drivers?date=${delivery!.plannedDate}`), enabled: open && !!delivery });
  const m = useMutation({
    mutationFn: () => api.post(`/admin/dispatch/deliveries/${delivery!.id}/driver`, { driverId: Number(driverId) }),
    onSuccess: () => {
      toast.success(t('dspc.driverAssignedAndNotified'));
      qc.invalidateQueries({ predicate: (q) => ['dispatch-board', 'deliveries', 'delivery'].includes(String(q.queryKey[0])) });
      onClose();
    },
    onError: toast.error,
  });
  useEffect(() => {
    setDriverId('');
  }, [open]);
  if (!delivery) return null;
  const list = drivers.data?.drivers ?? [];
  return (
    <Modal open={open} onClose={onClose} title={`${delivery.driver ? t('dspc.reassign') : t('dspc.assign')} driver · ${delivery.reference}`} size="sm" footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button disabled={!driverId} loading={m.isPending} onClick={() => m.mutate()}>{t('dspc.assign')}</Button></>}>
      <div className="space-y-1.5">
        {list.map((d: any) => (
          <button
            key={d.id}
            disabled={!d.eligible}
            onClick={() => setDriverId(String(d.id))}
            className={cx('focus-ring flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50', driverId === String(d.id) ? 'border-brand bg-brand/5' : 'border-ink-200')}
          >
            <UserRound className="size-4 text-ink-400" />
            <span className="flex-1">
              <span className="block font-medium">{d.name}</span>
              <span className="text-xs text-ink-500">{d.phone}</span>
            </span>
            {d.eligible ? <CheckCircle2 className="size-4 text-emerald-600" /> : <span className="text-xs text-ink-500">{d.state.replace(/_/g, ' ').toLowerCase()}</span>}
          </button>
        ))}
      </div>
    </Modal>
  );
}
