import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Download, MapPin, Phone, Truck, Wallet } from 'lucide-react';
import { ORDER_STATUS_LABELS, PAYMENT_STATUS_LABELS, FAILURE_REASON_LABELS } from '@jgo/shared';
import { api, download, newIdempotencyKey } from '../../lib/api';
import { fmtDate, fmtDateTime, fmtWindow, formatMoney, formatWeight } from '../../lib/format';
import { MapView } from '../../components/MapView';
import { DeliveryStatusBadge, OrderStatusBadge, PaymentRecordBadge, PaymentStatusBadge } from '../../components/status';
import { Alert, Button, Card, CardHeader, ConfirmDialog, DL, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, useToast } from '../../components/ui';
import { OrderProgress } from './OrderProgress';

function PaymentModal({ order, open, onClose }: { order: any; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [amount, setAmount] = useState(order.outstanding);
  const [ref, setRef] = useState('');
  const [phone, setPhone] = useState('');
  const [key] = useState(newIdempotencyKey);
  const m = useMutation({
    mutationFn: () => api.post(`/customer/orders/${order.id}/payments`, { amount, providerReference: ref || null, payerPhone: phone || null, idempotencyKey: key }),
    onSuccess: () => {
      toast.success('Payment submitted — our finance team will verify it shortly.');
      qc.invalidateQueries({ queryKey: ['customer-order', String(order.id)] });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Submit a payment"
      description={`Order ${order.orderNumber} · outstanding ${formatMoney(order.outstanding)}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>
            Submit for verification
          </Button>
        </>
      }
    >
      {order.paymentMethod.instructions && (
        <Alert tone="info" className="mb-4" title={`Paying with ${order.paymentMethod.name}`}>
          <span className="whitespace-pre-line">{order.paymentMethod.instructions}</span>
        </Alert>
      )}
      <div className="space-y-3">
        <Field label="Amount paid (RWF)" required>
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />
        </Field>
        <Field label="Transaction reference" required={order.paymentMethod.requiresReference} hint="The ID from your Mobile Money / bank confirmation message">
          <Input value={ref} onChange={(e) => setRef(e.target.value)} />
        </Field>
        <Field label="Phone number used to pay">
          <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

export default function CustomerOrderDetail() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const [pay, setPay] = useState(false);
  const [cancel, setCancel] = useState(false);
  const q = useQuery({ queryKey: ['customer-order', id], queryFn: () => api.get(`/customer/orders/${id}`), refetchInterval: 60_000 });
  const cancelM = useMutation({
    mutationFn: (reason: string) => api.post(`/customer/orders/${id}/cancel`, { reason }),
    onSuccess: () => {
      toast.success('Order cancelled');
      setCancel(false);
      qc.invalidateQueries({ queryKey: ['customer-order', id] });
    },
    onError: toast.error,
  });
  if (q.isLoading) return <LoadingBlock rows={8} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data.order;
  const canCancel = ['PENDING', 'UNDER_REVIEW'].includes(o.status);
  const canPay = !o.paymentMethod.payOnDelivery && Number(o.outstanding) > 0 && !['CANCELLED', 'REJECTED'].includes(o.status) && o.paymentStatus !== 'PENDING_VERIFICATION';

  return (
    <div className="space-y-5">
      <PageHeader
        back={
          <Link to="/app/orders" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800">
            <ArrowLeft className="size-4" /> My orders
          </Link>
        }
        title={<span className="flex flex-wrap items-center gap-2">Order {o.orderNumber} <OrderStatusBadge status={o.status} /></span>}
        subtitle={`Placed ${fmtDateTime(o.createdAt)}`}
        actions={
          <>
            <Button variant="secondary" icon={Download} onClick={() => download(`/customer/orders/${o.id}/invoice`, `${o.orderNumber}.pdf`).catch(toast.error)}>
              {o.paymentStatus === 'PAID' ? 'Receipt' : 'Invoice'}
            </Button>
            {canPay && (
              <Button icon={Wallet} onClick={() => setPay(true)}>
                Submit payment
              </Button>
            )}
            {canCancel && (
              <Button variant="ghost" className="text-red-600" onClick={() => setCancel(true)}>
                Cancel order
              </Button>
            )}
          </>
        }
      />

      {sp.get('placed') && (
        <Alert tone="success" title={`Thank you! Your order number is ${o.orderNumber}.`}>
          We have received your order and will notify you as it is reviewed, prepared and delivered.
          {!o.paymentMethod.payOnDelivery && ' Submit your payment reference once you have paid so we can verify it.'}
        </Alert>
      )}

      <Card className="p-5">
        <OrderProgress status={o.status} />
        {o.status === 'REJECTED' && o.rejectionReason && <p className="mt-3 text-sm text-ink-600">Reason: {o.rejectionReason}</p>}
        {o.status === 'CANCELLED' && o.cancellationReason && <p className="mt-3 text-sm text-ink-600">Reason: {o.cancellationReason}</p>}
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title="Items" />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-ink-50 text-xs text-ink-500">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Product</th>
                    <th className="px-3 py-2 text-right font-medium">Qty</th>
                    <th className="px-3 py-2 text-right font-medium">Unit price</th>
                    <th className="px-3 py-2 text-right font-medium">Weight</th>
                    <th className="px-4 py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="tabular">
                  {o.items.map((i: any) => (
                    <tr key={i.id} className="border-t border-ink-100">
                      <td className="px-4 py-2.5">{i.productName}</td>
                      <td className="px-3 py-2.5 text-right">{i.quantity}</td>
                      <td className="px-3 py-2.5 text-right">{formatMoney(i.unitPrice)}</td>
                      <td className="px-3 py-2.5 text-right">{formatWeight(i.lineWeightKg)}</td>
                      <td className="px-4 py-2.5 text-right font-medium">{formatMoney(i.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="tabular space-y-1.5 border-t border-ink-100 px-4 py-3 text-sm">
              {[
                ['Total cylinders', o.totalQuantity],
                ['Total weight', formatWeight(o.totalWeightKg)],
                ['Subtotal', formatMoney(o.subtotal)],
                ['Delivery fee', formatMoney(o.deliveryFee)],
              ].map(([k, v]) => (
                <div key={k as string} className="flex justify-between text-ink-600">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
              <div className="flex justify-between pt-1 text-base font-semibold">
                <dt>Total</dt>
                <dd>{formatMoney(o.total)}</dd>
              </div>
              <div className="flex justify-between text-emerald-700">
                <dt>Paid (verified)</dt>
                <dd>{formatMoney(o.amountPaid)}</dd>
              </div>
              <div className="flex justify-between font-medium">
                <dt>Balance</dt>
                <dd>{formatMoney(o.outstanding)}</dd>
              </div>
            </dl>
          </Card>

          <Card>
            <CardHeader title="Payments" subtitle={<span className="inline-flex items-center gap-2">{o.paymentMethod.name} · <PaymentStatusBadge status={o.paymentStatus} /></span>} icon={Wallet} />
            {o.payments.length ? (
              <ul className="divide-y divide-ink-100">
                {o.payments.map((p: any) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                    <div>
                      <p className="tabular font-medium">{formatMoney(p.amount)}</p>
                      <p className="text-xs text-ink-500">
                        {p.reference} · {p.method}
                        {p.providerReference && ` · ref ${p.providerReference}`} · {fmtDateTime(p.paidAt)}
                      </p>
                      {p.failureReason && <p className="text-xs text-red-600">{p.failureReason}</p>}
                    </div>
                    <PaymentRecordBadge status={p.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-5 text-sm text-ink-500">{o.paymentMethod.payOnDelivery ? 'You will pay the driver when your order is delivered.' : 'No payments yet.'}</p>
            )}
          </Card>

          <Card>
            <CardHeader title="Order history" />
            <ol className="space-y-3 px-4 py-4">
              {[...o.statusHistory].reverse().map((h: any) => (
                <li key={h.id} className="flex gap-3 text-sm">
                  <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" />
                  <div>
                    <p className="font-medium">
                      {h.field === 'PAYMENT'
                        ? `Payment: ${PAYMENT_STATUS_LABELS[h.toValue as keyof typeof PAYMENT_STATUS_LABELS] ?? h.toValue}`
                        : ORDER_STATUS_LABELS[h.toValue as keyof typeof ORDER_STATUS_LABELS] ?? h.toValue}
                    </p>
                    <p className="text-xs text-ink-500">{fmtDateTime(h.createdAt)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Delivery" icon={MapPin} />
            <div className="space-y-3 p-4 text-sm">
              <p className="font-medium">{o.deliveryAddressLine}</p>
              {o.deliveryLandmark && <p className="text-ink-600">{o.deliveryLandmark}</p>}
              <p className="text-ink-600">{o.preferredDate ? `${fmtDate(o.preferredDate)} · ${fmtWindow(o.preferredWindowStart, o.preferredWindowEnd)}` : 'Earliest available delivery'}</p>
              {o.deliveryInstructions && <p className="rounded-lg bg-ink-50 p-2 text-xs text-ink-600">“{o.deliveryInstructions}”</p>}
            </div>
            <MapView markers={[{ id: 'd', lat: Number(o.latitude), lng: Number(o.longitude), color: '#e8591a' }]} className="h-48 border-t border-ink-100" />
          </Card>

          {o.delivery && (
            <Card>
              <CardHeader title="Your delivery" icon={Truck} actions={<DeliveryStatusBadge status={o.delivery.status} />} />
              <div className="p-4">
                <DL
                  cols={1}
                  items={[
                    ['Scheduled', `${fmtDate(o.delivery.plannedDate)}${o.delivery.plannedArrival ? ` · est. arrival ${o.delivery.plannedArrival}` : ''}`],
                    ['Driver', o.delivery.driver?.name ?? 'To be assigned'],
                    ['Truck', o.delivery.truck?.registrationNumber],
                  ]}
                />
                {o.delivery.driver?.phone && (
                  <a href={`tel:${o.delivery.driver.phone}`} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand">
                    <Phone className="size-4" /> Call driver
                  </a>
                )}
                <p className="mt-3 text-xs text-ink-500">Arrival times are estimates based on the planned route.</p>
              </div>
            </Card>
          )}

          {o.proofOfDelivery && (
            <Card>
              <CardHeader title={o.proofOfDelivery.status === 'DELIVERED' ? 'Proof of delivery' : 'Delivery attempt'} icon={CheckCircle2} />
              <div className="space-y-2 p-4 text-sm">
                <p>{fmtDateTime(o.proofOfDelivery.completedAt)}</p>
                {o.proofOfDelivery.recipientName && <p>Received by {o.proofOfDelivery.recipientName}</p>}
                {o.proofOfDelivery.failureReason && <p className="text-red-700">{FAILURE_REASON_LABELS[o.proofOfDelivery.failureReason as keyof typeof FAILURE_REASON_LABELS]}</p>}
                {o.proofOfDelivery.signaturePath && <img src={o.proofOfDelivery.signaturePath} alt="Signature" className="h-20 rounded border border-ink-200 bg-white" />}
              </div>
            </Card>
          )}
        </div>
      </div>

      {canPay && <PaymentModal order={o} open={pay} onClose={() => setPay(false)} />}
      <ConfirmDialog
        open={cancel}
        onClose={() => setCancel(false)}
        title="Cancel this order?"
        description="You can cancel while the order is still awaiting review."
        reasonLabel="Why are you cancelling?"
        reasonRequired
        tone="danger"
        confirmLabel="Cancel order"
        loading={cancelM.isPending}
        onConfirm={(r) => cancelM.mutate(r)}
      />
    </div>
  );
}
