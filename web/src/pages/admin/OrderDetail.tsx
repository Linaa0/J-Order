import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  Download,
  FileClock,
  MapPin,
  MessageSquare,
  PackageCheck,
  Phone,
  Play,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  Truck,
  Undo2,
  Wallet,
  XCircle,
} from 'lucide-react';
import { type OrderStatus, type Permission } from '@jgo/shared';
import { deliveryStatusLabel, customerTypeLabel, failureReasonLabel, historyLabel, orderStatusLabel, paymentStatusLabel, stopStatusLabel } from '../../lib/labels';
import { customerUpdateLink } from '../../lib/whatsapp';
import { api, download, newIdempotencyKey } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { displayEmail, fmtDate, fmtDateTime, fmtWindow, formatMoney, formatWeight } from '../../lib/format';
import { MapView } from '../../components/MapView';
import { ClassificationBadge, DeliveryStatusBadge, GroupStatusBadge, OrderStatusBadge, PaymentRecordBadge, PaymentStatusBadge, StopStatusBadge } from '../../components/status';
import { Alert, Badge, Button, Card, CardHeader, ConfirmDialog, DL, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Select, Textarea, useToast } from '../../components/ui';
import { t, tMaybe } from '../../i18n';

interface Action {
  to: OrderStatus;
  labelKey: string;
  perm: Permission;
  icon: typeof CheckCircle2;
  variant: 'primary' | 'secondary' | 'danger' | 'accent' | 'ghost';
  reason?: 'required' | 'optional';
  confirmKey: string;
}

const ACTIONS: Partial<Record<OrderStatus, Action[]>> = {
  PENDING: [
    { to: 'UNDER_REVIEW', labelKey: 'od.startReview', perm: 'orders.review', icon: Search, variant: 'secondary', confirmKey: 'od.startReviewQ' },
    { to: 'APPROVED', labelKey: 'od.approve', perm: 'orders.review', icon: CheckCircle2, variant: 'primary', confirmKey: 'od.approveQ' },
    { to: 'REJECTED', labelKey: 'od.reject', perm: 'orders.review', icon: XCircle, variant: 'danger', reason: 'required', confirmKey: 'od.rejectQ' },
  ],
  UNDER_REVIEW: [
    { to: 'APPROVED', labelKey: 'od.approve', perm: 'orders.review', icon: CheckCircle2, variant: 'primary', confirmKey: 'od.approveQ' },
    { to: 'REJECTED', labelKey: 'od.reject', perm: 'orders.review', icon: XCircle, variant: 'danger', reason: 'required', confirmKey: 'od.rejectQ' },
  ],
  APPROVED: [{ to: 'PROCESSING', labelKey: 'od.startPrep', perm: 'orders.process', icon: Play, variant: 'primary', confirmKey: 'od.startPrepQ' }],
  PROCESSING: [{ to: 'READY_FOR_DISPATCH', labelKey: 'od.ready', perm: 'orders.process', icon: PackageCheck, variant: 'primary', confirmKey: 'od.readyQ' }],
  READY_FOR_DISPATCH: [{ to: 'PROCESSING', labelKey: 'od.backToProcessing', perm: 'orders.process', icon: Undo2, variant: 'secondary', reason: 'optional', confirmKey: 'od.backToProcessingQ' }],
  FAILED_DELIVERY: [{ to: 'READY_FOR_DISPATCH', labelKey: 'od.reschedule', perm: 'orders.process', icon: RotateCcw, variant: 'primary', reason: 'optional', confirmKey: 'od.rescheduleQ' }],
};
const CANCELLABLE: OrderStatus[] = ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH', 'FAILED_DELIVERY'];

function RecordPaymentModal({ order, onClose }: { order: any; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const methods = useQuery({ queryKey: ['payment-methods-admin'], queryFn: () => api.get('/admin/payments/methods') });
  const [f, setF] = useState({ amount: order.outstanding, methodId: String(order.paymentMethod.id), providerReference: '', notes: '' });
  const [key] = useState(newIdempotencyKey);
  const m = useMutation({
    mutationFn: () => api.post('/admin/payments', { orderId: order.id, amount: f.amount, methodId: Number(f.methodId), providerReference: f.providerReference || null, notes: f.notes || null, idempotencyKey: key }),
    onSuccess: () => {
      toast.success(can('payments.verify') ? t('od.paymentRecordedVerified') : t('od.paymentRecordedPending'));
      qc.invalidateQueries({ queryKey: ['admin-order', String(order.id)] });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title={t('od.recordPayment')} description={t('orders.submitPaymentDesc', { order: order.orderNumber, amount: formatMoney(order.outstanding) })} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('od.recordPayment')}</Button></>}>
      <div className="space-y-3">
        <Field label={t('od.amountRwf')} required>
          <Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') })} />
        </Field>
        <Field label={t('od.method')} required>
          <Select value={f.methodId} onChange={(e) => setF({ ...f, methodId: e.target.value })}>
            {methods.data?.methods.filter((x: any) => x.active).map((x: any) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </Select>
        </Field>
        <Field label={t('od.providerRef')} hint={t('od.providerRefHint')}>
          <Input value={f.providerReference} onChange={(e) => setF({ ...f, providerReference: e.target.value })} />
        </Field>
        <Field label={t('driver.notes')}>
          <Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
        {!can('payments.verify') && <Alert tone="info">{t('od.financeWillVerify')}</Alert>}
      </div>
    </Modal>
  );
}

function Timeline({ items }: { items: { id: any; title: React.ReactNode; meta: React.ReactNode; tone?: string }[] }) {
  if (!items.length) return <p className="px-4 py-5 text-sm text-ink-500">{t('od.nothingRecorded')}</p>;
  return (
    <ol className="relative space-y-4 px-4 py-4">
      {items.map((i, idx) => (
        <li key={i.id} className="relative flex gap-3">
          {idx < items.length - 1 && <span className="absolute top-4 left-[4.5px] h-full w-px bg-ink-200" />}
          <span className={`relative mt-1.5 size-2.5 shrink-0 rounded-full ring-4 ring-white ${i.tone ?? 'bg-brand'}`} />
          <div className="min-w-0 text-sm">
            <div className="font-medium text-ink-900">{i.title}</div>
            <div className="text-xs text-ink-500">{i.meta}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export default function AdminOrderDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const [action, setAction] = useState<Action | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [note, setNote] = useState('');
  const [rejectPay, setRejectPay] = useState<any>(null);
  const q = useQuery({ queryKey: ['admin-order', id], queryFn: () => api.get(`/admin/orders/${id}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-order', id] });
  const transition = useMutation({
    mutationFn: ({ status, reason }: { status: OrderStatus; reason?: string }) => api.post(`/admin/orders/${id}/status`, { status, reason: reason || null }),
    onSuccess: (_d, v) => {
      toast.success(t('od.orderNowStatus', { status: orderStatusLabel(v.status) }));
      setAction(null);
      setCancelOpen(false);
      refresh();
      qc.invalidateQueries({ queryKey: ['admin-orders'] });
    },
    onError: toast.error,
  });
  const addNote = useMutation({
    mutationFn: () => api.post(`/admin/orders/${id}/notes`, { body: note }),
    onSuccess: () => {
      setNote('');
      refresh();
    },
    onError: toast.error,
  });
  const verify = useMutation({ mutationFn: (pid: number) => api.post(`/admin/payments/${pid}/verify`, {}), onSuccess: () => { toast.success(t('od.paymentVerified')); refresh(); }, onError: toast.error });
  const reject = useMutation({ mutationFn: ({ pid, reason }: { pid: number; reason: string }) => api.post(`/admin/payments/${pid}/reject`, { reason }), onSuccess: () => { toast.success(t('od.paymentRejected')); setRejectPay(null); refresh(); }, onError: toast.error });

  if (q.isLoading) return <LoadingBlock rows={10} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data.order;
  const actions = (ACTIONS[o.status as OrderStatus] ?? []).filter((a) => can(a.perm));
  const canCancel = CANCELLABLE.includes(o.status) && can('orders.cancel');
  const needsPaymentForDispatch = o.status === 'PROCESSING' && o.paymentStatus !== 'PAID' && !o.paymentMethod.payOnDelivery;

  const statusTimeline = o.statusHistory.map((h: any) => ({
    id: h.id,
    title: <span>{historyLabel(h)}</span>,
    meta: (
      <>
        {fmtDateTime(h.createdAt)} · {h.actor ?? t('od.system')}
        {h.reason && <span className="block text-ink-600">{h.reason}</span>}
      </>
    ),
    tone: h.field === 'WHATSAPP' ? 'bg-[#25D366]' : h.field === 'CUSTOMER' ? 'bg-accent' : h.field === 'PAYMENT' ? 'bg-emerald-500' : h.field === 'CLASSIFICATION' ? 'bg-violet-500' : ['REJECTED', 'CANCELLED', 'FAILED_DELIVERY'].includes(h.toValue) ? 'bg-red-500' : 'bg-brand',
  }));

  return (
    <div className="space-y-5">
      <PageHeader
        back={
          <Link to="/admin/orders" className="no-print mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800">
            <ArrowLeft className="size-4" /> {t('admin.nav.orders')}
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            {o.orderNumber} <OrderStatusBadge status={o.status} /> <PaymentStatusBadge status={o.paymentStatus} /> <ClassificationBadge value={o.classification} />
          </span>
        }
        subtitle={`${t('orders.placedOn', { date: fmtDateTime(o.createdAt) })} · ID ${o.id}${o.reviewedBy ? ` · ${t('od.reviewedBy', { name: o.reviewedBy })}` : ''}`}
        actions={
          <>
            {actions.map((a) => (
              <Button key={a.to} variant={a.variant} icon={a.icon} onClick={() => setAction(a)}>
                {t(a.labelKey)}
              </Button>
            ))}
            {canCancel && (
              <Button variant="ghost" icon={Ban} className="text-red-600" onClick={() => setCancelOpen(true)}>
                {t('common.cancel')}
              </Button>
            )}
            <Button variant="secondary" icon={Download} onClick={() => download(`/admin/orders/${o.id}/invoice`, `${o.orderNumber}.pdf`).catch(toast.error)}>
              {t('orders.invoice')}
            </Button>
            <Button variant="secondary" icon={Printer} onClick={() => window.print()}>
              {t('od.print')}
            </Button>
          </>
        }
      />

      {needsPaymentForDispatch && (
        <Alert tone="warning" title={t('od.paymentBeforeDispatch')}>
          {t('od.paymentBeforeDispatchBody', { method: o.paymentMethod.name, amount: formatMoney(o.outstanding) })}
        </Alert>
      )}
      {o.status === 'REJECTED' && <Alert tone="error" title={orderStatusLabel('REJECTED')}>{o.rejectionReason}</Alert>}
      {o.status === 'CANCELLED' && <Alert tone="warning" title={orderStatusLabel('CANCELLED')}>{o.cancellationReason}</Alert>}

      <Card className="no-print p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm">
            <p className="font-semibold text-ink-900">{o.whatsappSentAt ? t('od.whatsappSent', { date: fmtDateTime(o.whatsappSentAt) }) : t('od.whatsappNotSent')}</p>
            <p className="text-ink-600">{o.customerConfirmedDeliveryAt ? t('od.customerConfirmed', { date: fmtDateTime(o.customerConfirmedDeliveryAt) }) : t('od.whatsappHint')}</p>
          </div>
          {customerUpdateLink(o.deliveryContactPhone || o.customer.phone, o, o.customer.contactPerson || o.customer.displayName, orderStatusLabel(o.status), paymentStatusLabel(o.paymentStatus)) && (
            <a
              href={customerUpdateLink(o.deliveryContactPhone || o.customer.phone, o, o.customer.contactPerson || o.customer.displayName, orderStatusLabel(o.status), paymentStatusLabel(o.paymentStatus))!}
              target="_blank"
              rel="noopener noreferrer"
              className="focus-ring inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[#25D366] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1ebe5a]"
            >
              <MessageSquare className="size-4" /> {t('od.whatsappSendStatus')}
            </a>
          )}
        </div>
      </Card>
      {o.customer.verificationStatus !== 'VERIFIED' && ['PENDING', 'UNDER_REVIEW'].includes(o.status) && (
        <Alert tone="info" title={t('od.customerUnverified')}>
          {t('od.customerUnverifiedBody')} <Link className="font-medium underline" to={`/admin/customers/${o.customer.id}`}>{t('od.openCustomer')}</Link>
        </Alert>
      )}

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <div className="grid gap-5 md:grid-cols-2">
            <Card>
              <CardHeader title={t('whatsapp.customer')} icon={ShieldCheck} actions={<Link to={`/admin/customers/${o.customer.id}`} className="text-xs font-medium text-brand hover:underline">{t('menu.profile')}</Link>} />
              <div className="p-4">
                <DL
                  items={[
                    [t('od.name'), <span className="font-medium">{o.customer.displayName}</span>],
                    [t('od.type'), customerTypeLabel(o.customer.customerType)],
                    [t('auth.tin'), o.customer.tin],
                    [t('auth.purchaseCode'), o.customer.purchaseCode],
                    [t('auth.phone'), o.customer.phone ? <a href={`tel:${o.customer.phone}`} className="text-brand">{o.customer.phone}</a> : null],
                    [t('od.email'), displayEmail(o.customer.email)],
                    [t('auth.contactPerson'), o.customer.contactPerson],
                    [t('od.verification'), o.customer.verificationStatus === 'VERIFIED' ? <Badge tone="green">{t('enum.verification.VERIFIED')}</Badge> : <Badge tone="amber">{t('enum.verification.UNVERIFIED')}</Badge>],
                  ]}
                />
              </div>
            </Card>
            <Card className="overflow-hidden">
              <CardHeader title={t('checkout.deliveryAddress')} icon={MapPin} />
              <div className="space-y-1 p-4 text-sm">
                <p className="font-medium">{o.deliveryAddressLine}</p>
                <p className="text-ink-600">{[o.deliverySector, o.deliveryDistrict].filter(Boolean).join(', ')}</p>
                {o.deliveryLandmark && <p className="text-ink-600">{o.deliveryLandmark}</p>}
                <p className="text-ink-600">{t('od.contact', { phone: o.deliveryContactPhone ?? '—' })}</p>
                <p className="text-ink-600">
                  {t('od.requested')}: {o.preferredDate ? fmtDate(o.preferredDate) : t('checkout.earliest')} · {fmtWindow(o.preferredWindowStart, o.preferredWindowEnd)}
                </p>
                {o.deliveryInstructions && <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900">{o.deliveryInstructions}</p>}
                <p className="tabular text-xs text-ink-400">
                  {Number(o.latitude).toFixed(5)}, {Number(o.longitude).toFixed(5)}
                </p>
              </div>
              <MapView markers={[{ id: 'o', lat: Number(o.latitude), lng: Number(o.longitude), color: '#e8591a' }]} className="no-print h-40 border-t border-ink-100" />
            </Card>
          </div>

          <Card>
            <CardHeader title={t('od.productsBreakdown')} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-ink-50 text-[11px] text-ink-500 uppercase">
                  <tr>
                    <th className="px-4 py-2 text-left font-semibold">{t('orders.product')}</th>
                    <th className="px-3 py-2 text-left font-semibold">SKU</th>
                    <th className="px-3 py-2 text-right font-semibold">{t('orders.qty')}</th>
                    <th className="px-3 py-2 text-right font-semibold">{t('orders.unitPrice')}</th>
                    <th className="px-3 py-2 text-right font-semibold">{t('od.unitWeight')}</th>
                    <th className="px-3 py-2 text-right font-semibold">{t('od.lineWeight')}</th>
                    <th className="px-4 py-2 text-right font-semibold">{t('orders.amount')}</th>
                  </tr>
                </thead>
                <tbody className="tabular">
                  {o.items.map((i: any) => (
                    <tr key={i.id} className="border-t border-ink-100">
                      <td className="px-4 py-2.5 font-medium">{i.productName}</td>
                      <td className="px-3 py-2.5 text-xs text-ink-500">{i.sku}</td>
                      <td className="px-3 py-2.5 text-right">{i.quantity}</td>
                      <td className="px-3 py-2.5 text-right">{formatMoney(i.unitPrice)}</td>
                      <td className="px-3 py-2.5 text-right">{formatWeight(i.unitWeightKg)}</td>
                      <td className="px-3 py-2.5 text-right">{formatWeight(i.lineWeightKg)}</td>
                      <td className="px-4 py-2.5 text-right font-medium">{formatMoney(i.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="tabular border-t border-ink-200 text-sm">
                  <tr>
                    <td className="px-4 py-2 font-medium" colSpan={2}>{t('od.totals')}</td>
                    <td className="px-3 py-2 text-right font-medium">{o.totalQuantity}</td>
                    <td />
                    <td />
                    <td className="px-3 py-2 text-right font-medium">{formatWeight(o.totalWeightKg)}</td>
                    <td className="px-4 py-2 text-right">{formatMoney(o.subtotal)}</td>
                  </tr>
                  <tr className="text-ink-600">
                    <td className="px-4 py-1" colSpan={6}>{t('orders.deliveryFee')}</td>
                    <td className="px-4 py-1 text-right">{formatMoney(o.deliveryFee)}</td>
                  </tr>
                  <tr className="text-base font-semibold">
                    <td className="px-4 py-2" colSpan={6}>{t('orders.total')}</td>
                    <td className="px-4 py-2 text-right">{formatMoney(o.total)}</td>
                  </tr>
                  <tr className="text-emerald-700">
                    <td className="px-4 py-1" colSpan={6}>{t('orders.paidVerified')}</td>
                    <td className="px-4 py-1 text-right">{formatMoney(o.amountPaid)}</td>
                  </tr>
                  <tr className="font-medium">
                    <td className="px-4 pt-1 pb-3" colSpan={6}>{t('orders.balance')}</td>
                    <td className="px-4 pt-1 pb-3 text-right">{formatMoney(o.outstanding)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>

          <Card>
            <CardHeader
              title={t('orders.payments')}
              subtitle={`${o.paymentMethod.name}${o.paymentMethod.payOnDelivery ? ` · ${t('od.payOnDelivery')}` : ''}`}
              icon={Wallet}
              actions={can('payments.record') && Number(o.outstanding) > 0 && !['CANCELLED', 'REJECTED'].includes(o.status) && <Button size="sm" variant="secondary" onClick={() => setPayOpen(true)}>{t('od.recordPayment')}</Button>}
            />
            {o.payments.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-ink-50 text-[11px] text-ink-500 uppercase">
                    <tr>
                      <th className="px-4 py-2 text-left font-semibold">{t('od.reference')}</th>
                      <th className="px-3 py-2 text-left font-semibold">{t('od.methodRef')}</th>
                      <th className="px-3 py-2 text-right font-semibold">{t('orders.amount')}</th>
                      <th className="px-3 py-2 text-left font-semibold">{t('ordersList.status')}</th>
                      <th className="px-3 py-2 text-left font-semibold">{t('od.verification')}</th>
                      <th className="px-4 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {o.payments.map((p: any) => (
                      <tr key={p.id} className="border-t border-ink-100 align-top">
                        <td className="px-4 py-2.5">
                          <p className="font-medium">{p.reference}</p>
                          <p className="text-xs text-ink-500">{fmtDateTime(p.paidAt)} · {t('od.via', { source: p.source.toLowerCase() })}</p>
                        </td>
                        <td className="px-3 py-2.5 text-xs">
                          {p.method}
                          <br />
                          <span className="text-ink-500">{p.providerReference ?? '—'}</span>
                        </td>
                        <td className="tabular px-3 py-2.5 text-right font-medium">{formatMoney(p.amount)}</td>
                        <td className="px-3 py-2.5"><PaymentRecordBadge status={p.status} /></td>
                        <td className="px-3 py-2.5 text-xs text-ink-600">{p.verifiedBy ? `${p.verifiedBy} · ${fmtDateTime(p.verifiedAt)}` : p.failureReason ?? '—'}</td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {p.status === 'PENDING_VERIFICATION' && can('payments.verify') && (
                            <span className="inline-flex gap-1">
                              <Button size="xs" loading={verify.isPending} onClick={() => verify.mutate(p.id)}>{t('od.verify')}</Button>
                              <Button size="xs" variant="ghost" className="text-red-600" onClick={() => setRejectPay(p)}>{t('od.reject')}</Button>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="px-4 py-5 text-sm text-ink-500">{t('dashboard.noPayments')}</p>
            )}
          </Card>

          <Card>
            <CardHeader title={t('od.internalNotes')} icon={MessageSquare} subtitle={t('od.staffOnly')} />
            {can('orders.notes') && (
              <form
                className="no-print flex gap-2 border-b border-ink-100 p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (note.trim()) addNote.mutate();
                }}
              >
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('od.notePlaceholder')} />
                <Button type="submit" loading={addNote.isPending} disabled={!note.trim()}>
                  {t('shop.add')}
                </Button>
              </form>
            )}
            {o.notes.length ? (
              <ul className="divide-y divide-ink-100">
                {o.notes.map((n: any) => (
                  <li key={n.id} className="px-4 py-3 text-sm">
                    <p className="whitespace-pre-line">{n.body}</p>
                    <p className="mt-1 text-xs text-ink-500">{n.author} · {fmtDateTime(n.createdAt)}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-4 text-sm text-ink-500">{t('od.noNotes')}</p>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title={t('od.deliveryAssignment')} icon={Truck} />
            <div className="space-y-3 p-4 text-sm">
              {o.group && (
                <p className="flex items-center justify-between">
                  <span className="text-ink-500">{t('od.deliveryGroup')}</span>
                  <span className="flex items-center gap-2">
                    <Link className="font-medium text-brand hover:underline" to={`/admin/groups?focus=${o.group.id}`}>{o.group.reference}</Link>
                    <GroupStatusBadge status={o.group.status} />
                  </span>
                </p>
              )}
              {o.delivery ? (
                <>
                  <p className="flex items-center justify-between">
                    <span className="text-ink-500">{t('od.trip')}</span>
                    <span className="flex items-center gap-2">
                      <Link className="font-medium text-brand hover:underline" to={`/admin/deliveries/${o.delivery.id}`}>{o.delivery.reference}</Link>
                      <DeliveryStatusBadge status={o.delivery.status} />
                    </span>
                  </p>
                  <DL
                    cols={1}
                    items={[
                      [t('od.planned'), `${fmtDate(o.delivery.plannedDate)} · ${t('od.stopN', { n: o.delivery.sequence })}${o.delivery.plannedArrival ? ` · ${t('orders.estArrival', { time: o.delivery.plannedArrival })}` : ''}`],
                      [t('orders.truck'), `${o.delivery.truck.code} · ${o.delivery.truck.registrationNumber}`],
                      [t('orders.driver'), o.delivery.driver ? <span>{o.delivery.driver.name} {o.delivery.driver.phone && <a className="ml-1 inline-flex items-center gap-1 text-brand" href={`tel:${o.delivery.driver.phone}`}><Phone className="size-3" />{o.delivery.driver.phone}</a>}</span> : t('od.notAssigned')],
                      [t('od.stopStatus'), <StopStatusBadge status={o.delivery.stopStatus} />],
                    ]}
                  />
                </>
              ) : (
                <p className="text-ink-500">{['APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH'].includes(o.status) ? t('od.notPlanned') : t('od.noDelivery')}</p>
              )}
              {o.status === 'READY_FOR_DISPATCH' && can('dispatch.view') && (
                <Link to="/admin/dispatch" className="block text-sm font-medium text-brand hover:underline">
                  {t('od.planOnBoard')}
                </Link>
              )}
            </div>
          </Card>

          {o.proofOfDelivery && (
            <Card>
              <CardHeader title={o.proofOfDelivery.status === 'DELIVERED' ? t('orders.proofOfDelivery') : t('enum.orderStatus.FAILED_DELIVERY')} icon={CheckCircle2} />
              <div className="space-y-2 p-4 text-sm">
                <DL
                  cols={1}
                  items={[
                    [t('od.recorded'), fmtDateTime(o.proofOfDelivery.completedAt)],
                    ...(o.proofOfDelivery.recipientName ? [[t('driver.receivedBy'), o.proofOfDelivery.recipientName] as [string, string]] : []),
                    ...(o.proofOfDelivery.failureReason ? [[t('od.reason'), failureReasonLabel(o.proofOfDelivery.failureReason)] as [string, string]] : []),
                    [t('od.customerConfirmedLabel'), o.proofOfDelivery.customerConfirmed ? t('common.yes') : t('common.no')],
                    ...(o.proofOfDelivery.cashCollected ? [[t('od.cashCollected'), formatMoney(o.proofOfDelivery.cashCollected)] as [string, string]] : []),
                    ...(o.proofOfDelivery.notes ? [[t('driver.notes'), o.proofOfDelivery.notes] as [string, string]] : []),
                  ]}
                />
                <div className="flex flex-wrap gap-2 pt-1">
                  {o.proofOfDelivery.signaturePath && <img src={o.proofOfDelivery.signaturePath} alt={t('orders.signature')} className="h-20 rounded border border-ink-200 bg-white" />}
                  {o.proofOfDelivery.photoPath && (
                    <a href={o.proofOfDelivery.photoPath} target="_blank" rel="noreferrer">
                      <img src={o.proofOfDelivery.photoPath} alt={t('driver.photo')} className="h-20 rounded border border-ink-200 object-cover" />
                    </a>
                  )}
                </div>
              </div>
            </Card>
          )}

          <Card>
            <CardHeader title={t('history.title')} subtitle={t('od.historySubtitle')} icon={FileClock} />
            <Timeline items={statusTimeline} />
          </Card>

          {o.deliveryUpdates.length > 0 && (
            <Card>
              <CardHeader title={t('od.deliveryUpdates')} icon={Truck} />
              <Timeline
                items={o.deliveryUpdates.map((d: any) => ({
                  id: d.id,
                  title: `${d.fromStatus ? `${tMaybe(`enum.stopStatus.${d.fromStatus}`) ?? deliveryStatusLabel(d.fromStatus)} → ` : ''}${tMaybe(`enum.stopStatus.${d.toStatus}`) ?? deliveryStatusLabel(d.toStatus)}`,
                  meta: <>{fmtDateTime(d.createdAt)} · {d.actor ?? t('od.system')}{d.notes && <span className="block text-ink-600">{d.notes}</span>}</>,
                  tone: d.toStatus === 'FAILED' ? 'bg-red-500' : d.toStatus === 'DELIVERED' ? 'bg-emerald-500' : 'bg-teal-500',
                }))}
              />
            </Card>
          )}

          {o.groupHistory.length > 0 && (
            <Card>
              <CardHeader title={t('od.groupingHistory')} />
              <ul className="divide-y divide-ink-100 text-sm">
                {o.groupHistory.map((g: any) => (
                  <li key={g.id} className="px-4 py-2.5">
                    <p className="font-medium">{g.reference} {g.active ? <Badge tone="violet">{t('od.active')}</Badge> : <Badge tone="gray">{t('od.left')}</Badge>}</p>
                    <p className="text-xs text-ink-500">{t('od.addedBy', { date: fmtDateTime(g.addedAt), name: g.addedBy ?? t('od.system') })}{g.removedAt && ` · ${t('od.removedOn', { date: fmtDateTime(g.removedAt), reason: g.removalReason })}`}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card>
            <CardHeader title={t('od.auditTrail')} icon={ShieldCheck} />
            <ul className="scroll-thin max-h-80 divide-y divide-ink-100 overflow-y-auto text-sm">
              {o.auditTrail.map((a: any) => (
                <li key={a.id} className="px-4 py-2.5">
                  <p>{a.summary}</p>
                  <p className="text-xs text-ink-500">{a.actor ?? t('od.system')} · {fmtDateTime(a.createdAt)}</p>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={!!action}
        onClose={() => setAction(null)}
        title={action ? t(action.labelKey) : ''}
        description={action ? t(action.confirmKey) : undefined}
        confirmLabel={action ? t(action.labelKey) : undefined}
        tone={action?.variant === 'danger' ? 'danger' : 'primary'}
        reasonLabel={action?.reason ? (action.reason === 'required' ? t('od.reasonShared') : t('od.noteOptional')) : undefined}
        reasonRequired={action?.reason === 'required'}
        loading={transition.isPending}
        onConfirm={(reason) => action && transition.mutate({ status: action.to, reason })}
      >
        {action?.to === 'APPROVED' && <p className="text-sm text-ink-600">{t('od.approveReserves', { n: o.totalQuantity })}</p>}
      </ConfirmDialog>
      <ConfirmDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={t('orders.cancelOrder')}
        description={t('od.cancelBody')}
        reasonLabel={t('od.cancelReason')}
        reasonRequired
        tone="danger"
        confirmLabel={t('orders.cancelOrder')}
        loading={transition.isPending}
        onConfirm={(reason) => transition.mutate({ status: 'CANCELLED', reason })}
      >
        {Number(o.amountPaid) > 0 && <Alert tone="warning">{t('od.refundWarning', { amount: formatMoney(o.amountPaid) })}</Alert>}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!rejectPay}
        onClose={() => setRejectPay(null)}
        title={t('od.rejectPayment')}
        description={rejectPay ? `${rejectPay.reference} · ${formatMoney(rejectPay.amount)}` : ''}
        reasonLabel={t('od.reasonShared')}
        reasonRequired
        tone="danger"
        confirmLabel={t('od.rejectPayment')}
        loading={reject.isPending}
        onConfirm={(reason) => reject.mutate({ pid: rejectPay.id, reason })}
      />
      {payOpen && <RecordPaymentModal order={o} onClose={() => setPayOpen(false)} />}
    </div>
  );
}
