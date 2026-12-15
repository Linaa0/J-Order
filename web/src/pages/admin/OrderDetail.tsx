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
import { FAILURE_REASON_LABELS, ORDER_STATUS_LABELS, PAYMENT_STATUS_LABELS, type OrderStatus, type Permission } from '@jgo/shared';
import { api, download, newIdempotencyKey } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { displayEmail, fmtDate, fmtDateTime, fmtWindow, formatMoney, formatWeight } from '../../lib/format';
import { MapView } from '../../components/MapView';
import { ClassificationBadge, DeliveryStatusBadge, GroupStatusBadge, OrderStatusBadge, PaymentRecordBadge, PaymentStatusBadge, StopStatusBadge } from '../../components/status';
import { Alert, Badge, Button, Card, CardHeader, ConfirmDialog, DL, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, Select, Textarea, useToast } from '../../components/ui';

interface Action {
  to: OrderStatus;
  label: string;
  perm: Permission;
  icon: typeof CheckCircle2;
  variant: 'primary' | 'secondary' | 'danger' | 'accent' | 'ghost';
  reason?: 'required' | 'optional';
  confirm: string;
}

const ACTIONS: Partial<Record<OrderStatus, Action[]>> = {
  PENDING: [
    { to: 'UNDER_REVIEW', label: 'Start review', perm: 'orders.review', icon: Search, variant: 'secondary', confirm: 'Mark this order as under review?' },
    { to: 'APPROVED', label: 'Approve', perm: 'orders.review', icon: CheckCircle2, variant: 'primary', confirm: 'Approve and reserve stock for this order?' },
    { to: 'REJECTED', label: 'Reject', perm: 'orders.review', icon: XCircle, variant: 'danger', reason: 'required', confirm: 'Reject this order?' },
  ],
  UNDER_REVIEW: [
    { to: 'APPROVED', label: 'Approve', perm: 'orders.review', icon: CheckCircle2, variant: 'primary', confirm: 'Approve and reserve stock for this order?' },
    { to: 'REJECTED', label: 'Reject', perm: 'orders.review', icon: XCircle, variant: 'danger', reason: 'required', confirm: 'Reject this order?' },
  ],
  APPROVED: [{ to: 'PROCESSING', label: 'Start preparation', perm: 'orders.process', icon: Play, variant: 'primary', confirm: 'Start preparing this order?' }],
  PROCESSING: [{ to: 'READY_FOR_DISPATCH', label: 'Ready for dispatch', perm: 'orders.process', icon: PackageCheck, variant: 'primary', confirm: 'Release this order to dispatch?' }],
  READY_FOR_DISPATCH: [{ to: 'PROCESSING', label: 'Back to processing', perm: 'orders.process', icon: Undo2, variant: 'secondary', reason: 'optional', confirm: 'Move this order back to processing?' }],
  FAILED_DELIVERY: [{ to: 'READY_FOR_DISPATCH', label: 'Reschedule delivery', perm: 'orders.process', icon: RotateCcw, variant: 'primary', reason: 'optional', confirm: 'Return this order to the dispatch queue?' }],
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
      toast.success(can('payments.verify') ? 'Payment recorded and verified' : 'Payment recorded — awaiting verification');
      qc.invalidateQueries({ queryKey: ['admin-order', String(order.id)] });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title="Record payment" description={`${order.orderNumber} · outstanding ${formatMoney(order.outstanding)}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Record payment</Button></>}>
      <div className="space-y-3">
        <Field label="Amount (RWF)" required>
          <Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') })} />
        </Field>
        <Field label="Method" required>
          <Select value={f.methodId} onChange={(e) => setF({ ...f, methodId: e.target.value })}>
            {methods.data?.methods.filter((x: any) => x.active).map((x: any) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Provider transaction reference" hint="Mobile Money / bank reference. Each reference can only be recorded once.">
          <Input value={f.providerReference} onChange={(e) => setF({ ...f, providerReference: e.target.value })} />
        </Field>
        <Field label="Notes">
          <Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
        {!can('payments.verify') && <Alert tone="info">A finance officer will verify this payment before it counts towards the balance.</Alert>}
      </div>
    </Modal>
  );
}

function Timeline({ items }: { items: { id: any; title: React.ReactNode; meta: React.ReactNode; tone?: string }[] }) {
  if (!items.length) return <p className="px-4 py-5 text-sm text-ink-500">Nothing recorded yet.</p>;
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
      toast.success(`Order ${ORDER_STATUS_LABELS[v.status].toLowerCase()}`);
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
  const verify = useMutation({ mutationFn: (pid: number) => api.post(`/admin/payments/${pid}/verify`, {}), onSuccess: () => { toast.success('Payment verified'); refresh(); }, onError: toast.error });
  const reject = useMutation({ mutationFn: ({ pid, reason }: { pid: number; reason: string }) => api.post(`/admin/payments/${pid}/reject`, { reason }), onSuccess: () => { toast.success('Payment rejected'); setRejectPay(null); refresh(); }, onError: toast.error });

  if (q.isLoading) return <LoadingBlock rows={10} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data.order;
  const actions = (ACTIONS[o.status as OrderStatus] ?? []).filter((a) => can(a.perm));
  const canCancel = CANCELLABLE.includes(o.status) && can('orders.cancel');
  const needsPaymentForDispatch = o.status === 'PROCESSING' && o.paymentStatus !== 'PAID' && !o.paymentMethod.payOnDelivery;

  const statusTimeline = o.statusHistory.map((h: any) => ({
    id: h.id,
    title:
      h.field === 'STATUS' ? (
        <span>{ORDER_STATUS_LABELS[h.toValue as OrderStatus] ?? h.toValue}</span>
      ) : h.field === 'PAYMENT' ? (
        <span>Payment: {PAYMENT_STATUS_LABELS[h.toValue as keyof typeof PAYMENT_STATUS_LABELS] ?? h.toValue}</span>
      ) : (
        <span>Classified as {h.toValue === 'GROUPED' ? 'grouped' : 'single'}</span>
      ),
    meta: (
      <>
        {fmtDateTime(h.createdAt)} · {h.actor ?? 'System'}
        {h.reason && <span className="block text-ink-600">{h.reason}</span>}
      </>
    ),
    tone: h.field === 'PAYMENT' ? 'bg-emerald-500' : h.field === 'CLASSIFICATION' ? 'bg-violet-500' : ['REJECTED', 'CANCELLED', 'FAILED_DELIVERY'].includes(h.toValue) ? 'bg-red-500' : 'bg-brand',
  }));

  return (
    <div className="space-y-5">
      <PageHeader
        back={
          <Link to="/admin/orders" className="no-print mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800">
            <ArrowLeft className="size-4" /> Orders
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            {o.orderNumber} <OrderStatusBadge status={o.status} /> <PaymentStatusBadge status={o.paymentStatus} /> <ClassificationBadge value={o.classification} />
          </span>
        }
        subtitle={`Placed ${fmtDateTime(o.createdAt)} · ID ${o.id}${o.reviewedBy ? ` · reviewed by ${o.reviewedBy}` : ''}`}
        actions={
          <>
            {actions.map((a) => (
              <Button key={a.to} variant={a.variant} icon={a.icon} onClick={() => setAction(a)}>
                {a.label}
              </Button>
            ))}
            {canCancel && (
              <Button variant="ghost" icon={Ban} className="text-red-600" onClick={() => setCancelOpen(true)}>
                Cancel
              </Button>
            )}
            <Button variant="secondary" icon={Download} onClick={() => download(`/admin/orders/${o.id}/invoice`, `${o.orderNumber}.pdf`).catch(toast.error)}>
              Invoice
            </Button>
            <Button variant="secondary" icon={Printer} onClick={() => window.print()}>
              Print
            </Button>
          </>
        }
      />

      {needsPaymentForDispatch && (
        <Alert tone="warning" title="Payment required before dispatch">
          This order is paid by {o.paymentMethod.name}. It can be released for dispatch once the full amount is verified (outstanding {formatMoney(o.outstanding)}).
        </Alert>
      )}
      {o.status === 'REJECTED' && <Alert tone="error" title="Rejected">{o.rejectionReason}</Alert>}
      {o.status === 'CANCELLED' && <Alert tone="warning" title="Cancelled">{o.cancellationReason}</Alert>}
      {o.customer.verificationStatus !== 'VERIFIED' && ['PENDING', 'UNDER_REVIEW'].includes(o.status) && (
        <Alert tone="info" title="Customer not yet verified">
          Check the customer's name, TIN and purchase code before approving. <Link className="font-medium underline" to={`/admin/customers/${o.customer.id}`}>Open customer</Link>
        </Alert>
      )}

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <div className="grid gap-5 md:grid-cols-2">
            <Card>
              <CardHeader title="Customer" icon={ShieldCheck} actions={<Link to={`/admin/customers/${o.customer.id}`} className="text-xs font-medium text-brand hover:underline">Profile</Link>} />
              <div className="p-4">
                <DL
                  items={[
                    ['Name', <span className="font-medium">{o.customer.displayName}</span>],
                    ['Type', o.customer.customerType === 'BUSINESS' ? 'Business' : 'Individual'],
                    ['TIN', o.customer.tin],
                    ['Purchase code', o.customer.purchaseCode],
                    ['Phone', o.customer.phone ? <a href={`tel:${o.customer.phone}`} className="text-brand">{o.customer.phone}</a> : null],
                    ['Email', displayEmail(o.customer.email)],
                    ['Contact person', o.customer.contactPerson],
                    ['Verification', o.customer.verificationStatus === 'VERIFIED' ? <Badge tone="green">Verified</Badge> : <Badge tone="amber">Unverified</Badge>],
                  ]}
                />
              </div>
            </Card>
            <Card className="overflow-hidden">
              <CardHeader title="Delivery address" icon={MapPin} />
              <div className="space-y-1 p-4 text-sm">
                <p className="font-medium">{o.deliveryAddressLine}</p>
                <p className="text-ink-600">{[o.deliverySector, o.deliveryDistrict].filter(Boolean).join(', ')}</p>
                {o.deliveryLandmark && <p className="text-ink-600">{o.deliveryLandmark}</p>}
                <p className="text-ink-600">Contact: {o.deliveryContactPhone ?? '—'}</p>
                <p className="text-ink-600">
                  Requested: {o.preferredDate ? fmtDate(o.preferredDate) : 'Earliest'} · {fmtWindow(o.preferredWindowStart, o.preferredWindowEnd)}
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
            <CardHeader title="Products & price breakdown" />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-ink-50 text-[11px] text-ink-500 uppercase">
                  <tr>
                    <th className="px-4 py-2 text-left font-semibold">Product</th>
                    <th className="px-3 py-2 text-left font-semibold">SKU</th>
                    <th className="px-3 py-2 text-right font-semibold">Qty</th>
                    <th className="px-3 py-2 text-right font-semibold">Unit price</th>
                    <th className="px-3 py-2 text-right font-semibold">Unit weight</th>
                    <th className="px-3 py-2 text-right font-semibold">Line weight</th>
                    <th className="px-4 py-2 text-right font-semibold">Amount</th>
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
                    <td className="px-4 py-2 font-medium" colSpan={2}>Totals</td>
                    <td className="px-3 py-2 text-right font-medium">{o.totalQuantity}</td>
                    <td />
                    <td />
                    <td className="px-3 py-2 text-right font-medium">{formatWeight(o.totalWeightKg)}</td>
                    <td className="px-4 py-2 text-right">{formatMoney(o.subtotal)}</td>
                  </tr>
                  <tr className="text-ink-600">
                    <td className="px-4 py-1" colSpan={6}>Delivery fee</td>
                    <td className="px-4 py-1 text-right">{formatMoney(o.deliveryFee)}</td>
                  </tr>
                  <tr className="text-base font-semibold">
                    <td className="px-4 py-2" colSpan={6}>Total</td>
                    <td className="px-4 py-2 text-right">{formatMoney(o.total)}</td>
                  </tr>
                  <tr className="text-emerald-700">
                    <td className="px-4 py-1" colSpan={6}>Paid (verified)</td>
                    <td className="px-4 py-1 text-right">{formatMoney(o.amountPaid)}</td>
                  </tr>
                  <tr className="font-medium">
                    <td className="px-4 pt-1 pb-3" colSpan={6}>Outstanding balance</td>
                    <td className="px-4 pt-1 pb-3 text-right">{formatMoney(o.outstanding)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Payments"
              subtitle={`${o.paymentMethod.name}${o.paymentMethod.payOnDelivery ? ' · pay on delivery' : ''}`}
              icon={Wallet}
              actions={can('payments.record') && Number(o.outstanding) > 0 && !['CANCELLED', 'REJECTED'].includes(o.status) && <Button size="sm" variant="secondary" onClick={() => setPayOpen(true)}>Record payment</Button>}
            />
            {o.payments.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-ink-50 text-[11px] text-ink-500 uppercase">
                    <tr>
                      <th className="px-4 py-2 text-left font-semibold">Reference</th>
                      <th className="px-3 py-2 text-left font-semibold">Method / provider ref.</th>
                      <th className="px-3 py-2 text-right font-semibold">Amount</th>
                      <th className="px-3 py-2 text-left font-semibold">Status</th>
                      <th className="px-3 py-2 text-left font-semibold">Verification</th>
                      <th className="px-4 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {o.payments.map((p: any) => (
                      <tr key={p.id} className="border-t border-ink-100 align-top">
                        <td className="px-4 py-2.5">
                          <p className="font-medium">{p.reference}</p>
                          <p className="text-xs text-ink-500">{fmtDateTime(p.paidAt)} · via {p.source.toLowerCase()}</p>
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
                              <Button size="xs" loading={verify.isPending} onClick={() => verify.mutate(p.id)}>Verify</Button>
                              <Button size="xs" variant="ghost" className="text-red-600" onClick={() => setRejectPay(p)}>Reject</Button>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="px-4 py-5 text-sm text-ink-500">No payments recorded.</p>
            )}
          </Card>

          <Card>
            <CardHeader title="Internal notes" icon={MessageSquare} subtitle="Visible to staff only" />
            {can('orders.notes') && (
              <form
                className="no-print flex gap-2 border-b border-ink-100 p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (note.trim()) addNote.mutate();
                }}
              >
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note for colleagues…" />
                <Button type="submit" loading={addNote.isPending} disabled={!note.trim()}>
                  Add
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
              <p className="px-4 py-4 text-sm text-ink-500">No notes.</p>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Delivery assignment" icon={Truck} />
            <div className="space-y-3 p-4 text-sm">
              {o.group && (
                <p className="flex items-center justify-between">
                  <span className="text-ink-500">Delivery group</span>
                  <span className="flex items-center gap-2">
                    <Link className="font-medium text-brand hover:underline" to={`/admin/groups?focus=${o.group.id}`}>{o.group.reference}</Link>
                    <GroupStatusBadge status={o.group.status} />
                  </span>
                </p>
              )}
              {o.delivery ? (
                <>
                  <p className="flex items-center justify-between">
                    <span className="text-ink-500">Trip</span>
                    <span className="flex items-center gap-2">
                      <Link className="font-medium text-brand hover:underline" to={`/admin/deliveries/${o.delivery.id}`}>{o.delivery.reference}</Link>
                      <DeliveryStatusBadge status={o.delivery.status} />
                    </span>
                  </p>
                  <DL
                    cols={1}
                    items={[
                      ['Planned', `${fmtDate(o.delivery.plannedDate)} · stop ${o.delivery.sequence}${o.delivery.plannedArrival ? ` · ETA ${o.delivery.plannedArrival}` : ''}`],
                      ['Truck', `${o.delivery.truck.code} · ${o.delivery.truck.registrationNumber}`],
                      ['Driver', o.delivery.driver ? <span>{o.delivery.driver.name} {o.delivery.driver.phone && <a className="ml-1 inline-flex items-center gap-1 text-brand" href={`tel:${o.delivery.driver.phone}`}><Phone className="size-3" />{o.delivery.driver.phone}</a>}</span> : 'Not assigned'],
                      ['Stop status', <StopStatusBadge status={o.delivery.stopStatus} />],
                    ]}
                  />
                </>
              ) : (
                <p className="text-ink-500">{['APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH'].includes(o.status) ? 'Not yet planned on a trip.' : 'No delivery assigned.'}</p>
              )}
              {o.status === 'READY_FOR_DISPATCH' && can('dispatch.view') && (
                <Link to="/admin/dispatch" className="block text-sm font-medium text-brand hover:underline">
                  Plan on the dispatch board →
                </Link>
              )}
            </div>
          </Card>

          {o.proofOfDelivery && (
            <Card>
              <CardHeader title={o.proofOfDelivery.status === 'DELIVERED' ? 'Proof of delivery' : 'Failed delivery'} icon={CheckCircle2} />
              <div className="space-y-2 p-4 text-sm">
                <DL
                  cols={1}
                  items={[
                    ['Recorded', fmtDateTime(o.proofOfDelivery.completedAt)],
                    ...(o.proofOfDelivery.recipientName ? [['Received by', o.proofOfDelivery.recipientName] as [string, string]] : []),
                    ...(o.proofOfDelivery.failureReason ? [['Reason', FAILURE_REASON_LABELS[o.proofOfDelivery.failureReason as keyof typeof FAILURE_REASON_LABELS]] as [string, string]] : []),
                    ['Customer confirmed', o.proofOfDelivery.customerConfirmed ? 'Yes' : 'No'],
                    ...(o.proofOfDelivery.cashCollected ? [['Cash collected', formatMoney(o.proofOfDelivery.cashCollected)] as [string, string]] : []),
                    ...(o.proofOfDelivery.notes ? [['Notes', o.proofOfDelivery.notes] as [string, string]] : []),
                  ]}
                />
                <div className="flex flex-wrap gap-2 pt-1">
                  {o.proofOfDelivery.signaturePath && <img src={o.proofOfDelivery.signaturePath} alt="Customer signature" className="h-20 rounded border border-ink-200 bg-white" />}
                  {o.proofOfDelivery.photoPath && (
                    <a href={o.proofOfDelivery.photoPath} target="_blank" rel="noreferrer">
                      <img src={o.proofOfDelivery.photoPath} alt="Delivery photo" className="h-20 rounded border border-ink-200 object-cover" />
                    </a>
                  )}
                </div>
              </div>
            </Card>
          )}

          <Card>
            <CardHeader title="Approval & processing history" icon={FileClock} />
            <Timeline items={statusTimeline} />
          </Card>

          {o.deliveryUpdates.length > 0 && (
            <Card>
              <CardHeader title="Delivery updates" icon={Truck} />
              <Timeline
                items={o.deliveryUpdates.map((d: any) => ({
                  id: d.id,
                  title: `${d.fromStatus ? `${d.fromStatus.replace(/_/g, ' ').toLowerCase()} → ` : ''}${d.toStatus.replace(/_/g, ' ').toLowerCase()}`,
                  meta: <>{fmtDateTime(d.createdAt)} · {d.actor ?? 'System'}{d.notes && <span className="block text-ink-600">{d.notes}</span>}</>,
                  tone: d.toStatus === 'FAILED' ? 'bg-red-500' : d.toStatus === 'DELIVERED' ? 'bg-emerald-500' : 'bg-teal-500',
                }))}
              />
            </Card>
          )}

          {o.groupHistory.length > 0 && (
            <Card>
              <CardHeader title="Grouping history" />
              <ul className="divide-y divide-ink-100 text-sm">
                {o.groupHistory.map((g: any) => (
                  <li key={g.id} className="px-4 py-2.5">
                    <p className="font-medium">{g.reference} {g.active ? <Badge tone="violet">Active</Badge> : <Badge tone="gray">Left</Badge>}</p>
                    <p className="text-xs text-ink-500">Added {fmtDateTime(g.addedAt)} by {g.addedBy ?? 'System'}{g.removedAt && ` · removed ${fmtDateTime(g.removedAt)}: ${g.removalReason}`}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card>
            <CardHeader title="Audit trail" icon={ShieldCheck} />
            <ul className="scroll-thin max-h-80 divide-y divide-ink-100 overflow-y-auto text-sm">
              {o.auditTrail.map((a: any) => (
                <li key={a.id} className="px-4 py-2.5">
                  <p>{a.summary}</p>
                  <p className="text-xs text-ink-500">{a.actor ?? 'System'} · {fmtDateTime(a.createdAt)}</p>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={!!action}
        onClose={() => setAction(null)}
        title={action?.label ?? ''}
        description={action?.confirm}
        confirmLabel={action?.label}
        tone={action?.variant === 'danger' ? 'danger' : 'primary'}
        reasonLabel={action?.reason ? (action.reason === 'required' ? 'Reason (shared with the customer)' : 'Note (optional)') : undefined}
        reasonRequired={action?.reason === 'required'}
        loading={transition.isPending}
        onConfirm={(reason) => action && transition.mutate({ status: action.to, reason })}
      >
        {action?.to === 'APPROVED' && <p className="text-sm text-ink-600">Approving reserves {o.totalQuantity} cylinder(s) from available stock.</p>}
      </ConfirmDialog>
      <ConfirmDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Cancel order"
        description="Reserved stock is released and the order is removed from any unassigned delivery group."
        reasonLabel="Cancellation reason"
        reasonRequired
        tone="danger"
        confirmLabel="Cancel order"
        loading={transition.isPending}
        onConfirm={(reason) => transition.mutate({ status: 'CANCELLED', reason })}
      >
        {Number(o.amountPaid) > 0 && <Alert tone="warning">This order has {formatMoney(o.amountPaid)} in verified payments. Finance will be alerted to review a refund.</Alert>}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!rejectPay}
        onClose={() => setRejectPay(null)}
        title="Reject payment"
        description={rejectPay ? `${rejectPay.reference} · ${formatMoney(rejectPay.amount)}` : ''}
        reasonLabel="Reason (shared with the customer)"
        reasonRequired
        tone="danger"
        confirmLabel="Reject payment"
        loading={reject.isPending}
        onConfirm={(reason) => reject.mutate({ pid: rejectPay.id, reason })}
      />
      {payOpen && <RecordPaymentModal order={o} onClose={() => setPayOpen(false)} />}
    </div>
  );
}
