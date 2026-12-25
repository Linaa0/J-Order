import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCircle2, Phone, Send } from 'lucide-react';
import {
  checkLoad,
  findWay,
  formatMoney,
  formatWeight,
  PROBLEM_CATEGORIES,
  PROBLEM_CATEGORY_LABELS,
  suggestDeliveryWay,
  type DeliveryArea,
  type DeliveryWayCode,
  type ProblemCategory,
} from '@jgo/shared';
import { api, newIdempotencyKey } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useConfig } from '../lib/branding';
import { DeliveryWayPicker, LoadMeter } from './flow';
import { Alert, Button, Checkbox, ConfirmDialog, cx, Field, Input, Modal, Select, Textarea, useToast } from './ui';
import { t, tn } from '../lib/i18n';

/**
 * Every action changes what several screens show (the desks, the counts in
 * the menu, the order page, the customer's page), so refresh everything that
 * is on screen after each one.
 */
export function useRefreshAll() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

/* ------------------------------------------------------------- Sales */

/** Choose area and delivery way, then accept (or save a change). */
export function AcceptPanel({ order, mode = 'accept', onDone }: { order: any; mode?: 'accept' | 'change'; onDone?: () => void }) {
  const toast = useToast();
  const refresh = useRefreshAll();
  const { deliveryWays } = useConfig();
  const weight = Number(order.totalWeightKg);
  const [area, setArea] = useState<DeliveryArea>(order.deliveryArea ?? 'KIGALI');
  const [way, setWay] = useState<DeliveryWayCode | null>(
    order.deliveryWay ?? suggestDeliveryWay(deliveryWays, order.deliveryArea ?? 'KIGALI', weight)?.code ?? null,
  );
  const m = useMutation({
    mutationFn: () => api[mode === 'accept' ? 'post' : 'put'](`/admin/orders/${order.id}/${mode === 'accept' ? 'accept' : 'delivery-way'}`, { deliveryArea: area, deliveryWay: way }),
    onSuccess: (r: any) => {
      const w = findWay(deliveryWays, way)?.label;
      toast.success(
        mode === 'change'
          ? t('Delivery way changed to {way}', { way: w })
          : r?.status === 'READY_AT_STORE'
            ? t('Accepted for {way}. It is already paid: put it on a trip in “Plan trips”.', { way: w })
            : t('Accepted for {way}. Finance has been asked to confirm payment. You can plan its trip now.', { way: w }),
      );
      refresh();
      onDone?.();
    },
    onError: toast.error,
  });
  const changed = mode === 'change' && (way !== order.deliveryWay || area !== order.deliveryArea);
  return (
    <div className="space-y-3">
      <DeliveryWayPicker
        area={area}
        way={way}
        weightKg={weight}
        onChange={(v) => {
          setArea(v.area);
          setWay(v.way);
        }}
      />
      <Button
        variant={mode === 'accept' ? 'primary' : 'secondary'}
        icon={CheckCircle2}
        className="w-full sm:w-auto"
        disabled={!way || (mode === 'change' && !changed)}
        loading={m.isPending}
        onClick={() => m.mutate()}
      >
        {mode === 'accept' ? t('Accept order') : t('Save delivery way')}
      </Button>
    </div>
  );
}

export function CancelOrderButton({ order, size = 'md', onDone }: { order: any; size?: 'sm' | 'md'; onDone?: () => void }) {
  const toast = useToast();
  const refresh = useRefreshAll();
  const [open, setOpen] = useState(false);
  const m = useMutation({
    mutationFn: (reason: string) => api.post(`/admin/orders/${order.id}/cancel`, { reason }),
    onSuccess: () => {
      toast.success(t('{order} cancelled', { order: order.orderNumber }));
      setOpen(false);
      refresh();
      onDone?.();
    },
    onError: toast.error,
  });
  return (
    <>
      <Button variant="ghost" size={size} icon={Ban} className="text-red-600 hover:bg-red-50" onClick={() => setOpen(true)}>{t('Cancel order')}</Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t('Cancel {order}?', { order: order.orderNumber })}
        description={t('Any stock held for it goes back on the shelf, and the customer is told why.')}
        reasonLabel={t('Reason (the customer will see this)')}
        reasonRequired
        tone="danger"
        confirmLabel={t('Cancel order')}
        loading={m.isPending}
        onConfirm={(reason) => m.mutate(reason)}
      >
        {Number(order.amountPaid) > 0 && <Alert tone="warning">{t('{amountPaid} has been paid. Finance will need to refund it.', { amountPaid: formatMoney(order.amountPaid) })}</Alert>}
      </ConfirmDialog>
    </>
  );
}

/** Sales closes a problem: either it is sorted, or the order goes back to the store to be delivered again. */
export function ResolveProblemForm({ order, onDone }: { order: any; onDone?: () => void }) {
  const toast = useToast();
  const refresh = useRefreshAll();
  const [outcome, setOutcome] = useState<'RESOLVED' | 'REDELIVER'>('RESOLVED');
  const [resolution, setResolution] = useState('');
  const [returned, setReturned] = useState(false);
  const m = useMutation({
    mutationFn: () => api.post(`/admin/orders/${order.id}/resolve`, { outcome, resolution, cylindersReturned: outcome === 'REDELIVER' ? returned : false }),
    onSuccess: () => {
      toast.success(outcome === 'REDELIVER' ? t('{order} goes back to “Plan trips” to be delivered again', { order: order.orderNumber }) : t('Problem marked as resolved'));
      refresh();
      onDone?.();
    },
    onError: toast.error,
  });
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('Outcome')}>
        {(
          [
            ['RESOLVED', 'Problem sorted', 'Close it. Nothing more needs to go out.'],
            ['REDELIVER', 'Deliver again', 'Send the order back to the store for a new handover.'],
          ] as const
        ).map(([v, label, desc]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={outcome === v}
            onClick={() => setOutcome(v)}
            className={cx('focus-ring rounded-xl border p-3 text-left transition', outcome === v ? 'border-brand bg-brand/5 shadow-[0_0_0_1px_var(--brand)]' : 'border-ink-200 hover:border-ink-300')}
          >
            <span className="block text-sm font-semibold text-ink-900">{t(label)}</span>
            <span className="mt-0.5 block text-xs text-ink-500">{t(desc)}</span>
          </button>
        ))}
      </div>
      {outcome === 'REDELIVER' && (
        <Checkbox
          checked={returned}
          onChange={setReturned}
          label={t('The driver brought the cylinders back to the store')}
          description={t('Tick this only if the gas came back. It is put back into stock before being held again for the new delivery.')}
        />
      )}
      <Field label={t('What was done')} required hint={t('The customer sees this.')}>
        <Textarea rows={3} value={resolution} onChange={(e) => setResolution(e.target.value)} maxLength={2000} placeholder={t('e.g. Called the customer and replaced the leaking cylinder.')} />
      </Field>
      <Button loading={m.isPending} disabled={resolution.trim().length < 3} onClick={() => m.mutate()}>
        {outcome === 'REDELIVER' ? t('Send back to the store') : t('Mark as resolved')}
      </Button>
    </div>
  );
}

/** Report a problem: the customer from their order page, or Sales on a customer's behalf. */
export function ReportProblemModal({ order, open, onClose, asStaff }: { order: any; open: boolean; onClose: () => void; asStaff?: boolean }) {
  const toast = useToast();
  const refresh = useRefreshAll();
  const [category, setCategory] = useState<ProblemCategory>(order.status === 'ON_THE_WAY' ? 'NOT_RECEIVED' : 'WRONG_ITEMS');
  const [description, setDescription] = useState('');
  const m = useMutation({
    mutationFn: () => api.post(asStaff ? `/admin/orders/${order.id}/problem` : `/customer/orders/${order.id}/problem`, { category, description }),
    onSuccess: () => {
      toast.success(asStaff ? t('Problem recorded for the customer') : t('Thank you. Our sales team has your report and will contact you.'));
      setDescription('');
      refresh();
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={asStaff ? t('Record a problem for the customer') : t('Report a problem')}
      description={asStaff ? t('{order} · the problem goes to the Sales desk', { order: order.orderNumber }) : t('Tell us what went wrong. Our sales team will call you to sort it out.')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="danger" loading={m.isPending} disabled={description.trim().length < 3} onClick={() => m.mutate()}>{t('Send report')}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('What happened?')} required>
          <Select value={category} onChange={(e) => setCategory(e.target.value as ProblemCategory)}>
            {PROBLEM_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(PROBLEM_CATEGORY_LABELS[c])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Details')} required>
          <Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} placeholder={t('e.g. One of the 12 kg cylinders smells of gas.')} />
        </Field>
      </div>
    </Modal>
  );
}

/** Sales confirms receipt for a customer who called in. */
export function ConfirmReceivedButton({ order, size = 'md' }: { order: any; size?: 'sm' | 'md' }) {
  const toast = useToast();
  const refresh = useRefreshAll();
  const [open, setOpen] = useState(false);
  const m = useMutation({
    mutationFn: () => api.post(`/admin/orders/${order.id}/confirm-received`, {}),
    onSuccess: () => {
      toast.success(t('{order} marked as received', { order: order.orderNumber }));
      setOpen(false);
      refresh();
    },
    onError: toast.error,
  });
  return (
    <>
      <Button size={size} variant="secondary" icon={Phone} onClick={() => setOpen(true)}>{t('Customer says received')}</Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t('Confirm for the customer?')}
        description={t('Use this when the customer tells you by phone that the gas arrived as expected. It closes the order.')}
        confirmLabel={t('Mark as received')}
        loading={m.isPending}
        onConfirm={() => m.mutate()}
      />
    </>
  );
}

/* ----------------------------------------------------------- Finance */

export function RecordPaymentModal({ order, onClose }: { order: any; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefreshAll();
  const { can } = useAuth();
  const methods = useQuery({ queryKey: ['payment-methods-admin'], queryFn: () => api.get('/admin/payments/methods') });
  const [f, setF] = useState({ amount: String(order.outstanding), methodId: String(order.paymentMethod?.id ?? order.paymentMethodId ?? ''), providerReference: '', notes: '' });
  const [key] = useState(newIdempotencyKey);
  const active = (methods.data?.methods ?? []).filter((x: any) => x.active);
  const methodId = f.methodId || String(active[0]?.id ?? '');
  const m = useMutation({
    mutationFn: () => api.post('/admin/payments', { orderId: order.id, amount: f.amount, methodId: Number(methodId), providerReference: f.providerReference || null, notes: f.notes || null, idempotencyKey: key }),
    onSuccess: () => {
      toast.success(can('payments.verify') ? t('Payment recorded and confirmed') : t('Payment recorded. Finance will confirm it.'));
      refresh();
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Record a payment')}
      description={t('{order} · {amount} still to pay', { order: order.orderNumber, amount: formatMoney(order.outstanding) })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          <Button loading={m.isPending} disabled={!Number(f.amount) || !methodId} onClick={() => m.mutate()}>{t('Record payment')}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('Amount (RWF)')} required>
          <Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') })} />
        </Field>
        <Field label={t('Paid by')} required>
          <Select value={methodId} onChange={(e) => setF({ ...f, methodId: e.target.value })}>
            {active.map((x: any) => (
              <option key={x.id} value={x.id}>
                {t(x.name)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Transaction reference')} hint={t('The Mobile Money or bank reference. Each one can be recorded only once.')}>
          <Input value={f.providerReference} onChange={(e) => setF({ ...f, providerReference: e.target.value })} />
        </Field>
        <Field label={t('Notes')}>
          <Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

/** Confirm or reject one payment the customer (or staff) declared. */
export function VerifyPaymentButtons({ payment }: { payment: any }) {
  const toast = useToast();
  const refresh = useRefreshAll();
  const [rejecting, setRejecting] = useState(false);
  const verify = useMutation({
    mutationFn: () => api.post(`/admin/payments/${payment.id}/verify`, {}),
    onSuccess: () => {
      toast.success(t('{amount} confirmed', { amount: formatMoney(payment.amount) }));
      refresh();
    },
    onError: toast.error,
  });
  const reject = useMutation({
    mutationFn: (reason: string) => api.post(`/admin/payments/${payment.id}/reject`, { reason }),
    onSuccess: () => {
      toast.success(t('Payment rejected. The customer has been told.'));
      setRejecting(false);
      refresh();
    },
    onError: toast.error,
  });
  return (
    <span className="inline-flex gap-1.5">
      <Button size="sm" icon={CheckCircle2} loading={verify.isPending} onClick={() => verify.mutate()}>{t('Confirm')}</Button>
      <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50" onClick={() => setRejecting(true)}>{t('Reject')}</Button>
      <ConfirmDialog
        open={rejecting}
        onClose={() => setRejecting(false)}
        title={t('Reject this payment?')}
        description={`${payment.reference} · ${formatMoney(payment.amount)}${payment.providerReference ? ` · ${t('ref {ref}', { ref: payment.providerReference })}` : ''}`}
        reasonLabel={t('Reason (the customer will see this)')}
        reasonRequired
        tone="danger"
        confirmLabel={t('Reject payment')}
        loading={reject.isPending}
        onConfirm={(r) => reject.mutate(r)}
      />
    </span>
  );
}

/* ------------------------------------------------------------- Store */

export interface Driver {
  driverName: string;
  driverPhone: string;
  vehiclePlate: string | null;
}

/**
 * The storekeeper hands a trip Sales planned to a driver: only the driver's
 * details are entered here. Sales already decided which orders go together.
 */
export function HandoverModal({ trip, drivers, onClose }: { trip: any; drivers: Driver[]; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefreshAll();
  const { deliveryWays } = useConfig();
  const way = findWay(deliveryWays, trip.deliveryWay as DeliveryWayCode)!;
  const load = checkLoad(way, Number(trip.totalWeightKg));
  const [f, setF] = useState({ driverName: '', driverPhone: '', vehiclePlate: '', notes: '' });
  const m = useMutation({
    mutationFn: () => api.post(`/admin/store/trips/${trip.id}/handover`, { ...f, vehiclePlate: f.vehiclePlate || null, notes: f.notes || null }),
    onSuccess: () => {
      const n = trip.orders.length;
      toast.success(tn(n, '{trip} handed to {driver}. The customer has been told the gas is on the way.', '{trip} handed to {driver}. {n} customers have been told the gas is on the way.', { trip: trip.reference, driver: f.driverName }));
      refresh();
      onClose();
    },
    onError: toast.error,
  });
  const ready = f.driverName.trim().length >= 2 && f.driverPhone.trim().length >= 9;
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={t('Hand over {trip} · {way}', { trip: trip.reference, way: way.label })}
      description={tn(trip.orders.length, '{n} order: {list}', '{n} orders: {list}', { list: trip.orders.map((o: any) => o.orderNumber).join(', ') })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('Back')}</Button>
          <Button icon={Send} loading={m.isPending} disabled={!ready} onClick={() => m.mutate()}>{t('Confirm handover')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-ink-200 p-3">
          <LoadMeter way={way} totalKg={Number(trip.totalWeightKg)} compact={trip.specialCase} />
        </div>
        {trip.specialCase && <Alert tone="warning">{t('Sales decided to send this trip below the minimum ({minKg}).', { minKg: formatWeight(way.minKg) })}</Alert>}
        {load.state === 'OVER_MAX' && <Alert tone="info">{t('More than one {label} trip can carry: the driver takes {trips} trips and comes back for the rest.', { label: way.label, trips: load.trips })}</Alert>}
        {drivers.length > 0 && (
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-ink-700">{t('Recent drivers')}</p>
            <div className="flex flex-wrap gap-1.5">
              {drivers.slice(0, 6).map((d) => (
                <button
                  key={d.driverPhone + d.driverName}
                  type="button"
                  onClick={() => setF({ ...f, driverName: d.driverName, driverPhone: d.driverPhone, vehiclePlate: d.vehiclePlate ?? '' })}
                  className={cx(
                    'focus-ring rounded-full border px-3 py-1 text-[13px] font-medium transition',
                    f.driverPhone === d.driverPhone && f.driverName === d.driverName ? 'border-brand bg-brand text-white' : 'border-ink-200 text-ink-700 hover:border-brand hover:text-brand',
                  )}
                >
                  {d.driverName}
                  {d.vehiclePlate ? ` · ${d.vehiclePlate}` : ''}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Driver\'s name')} required>
            <Input value={f.driverName} onChange={(e) => setF({ ...f, driverName: e.target.value })} autoComplete="off" />
          </Field>
          <Field label={t('Driver\'s phone')} required hint={t('Customers get this number to call the driver.')}>
            <Input type="tel" inputMode="tel" value={f.driverPhone} onChange={(e) => setF({ ...f, driverPhone: e.target.value })} placeholder={t('07X XXX XXXX')} />
          </Field>
          <Field label={t('Vehicle plate')}>
            <Input value={f.vehiclePlate} onChange={(e) => setF({ ...f, vehiclePlate: e.target.value.toUpperCase() })} placeholder={t('RAD 123 A')} />
          </Field>
          <Field label={t('Note')}>
            <Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder={t('Optional')} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}

/** Fix the driver details on a handover already recorded. */
export function EditDriverModal({ handover, onClose }: { handover: any; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefreshAll();
  const [f, setF] = useState({ driverName: handover.driverName, driverPhone: handover.driverPhone, vehiclePlate: handover.vehiclePlate ?? '', notes: handover.notes ?? '' });
  const m = useMutation({
    mutationFn: () => api.put(`/admin/store/handovers/${handover.id}`, { ...f, vehiclePlate: f.vehiclePlate || null, notes: f.notes || null }),
    onSuccess: () => {
      toast.success(t('Driver details updated'));
      refresh();
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={t('Edit driver · {trip}', { trip: handover.reference })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>{t('Save')}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('Driver\'s name')} required>
          <Input value={f.driverName} onChange={(e) => setF({ ...f, driverName: e.target.value })} />
        </Field>
        <Field label={t('Driver\'s phone')} required>
          <Input type="tel" value={f.driverPhone} onChange={(e) => setF({ ...f, driverPhone: e.target.value })} />
        </Field>
        <Field label={t('Vehicle plate')}>
          <Input value={f.vehiclePlate} onChange={(e) => setF({ ...f, vehiclePlate: e.target.value.toUpperCase() })} />
        </Field>
        <Field label={t('Note')}>
          <Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}
