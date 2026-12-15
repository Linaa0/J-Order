import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Download, MapPin, MessageCircle, Phone, Truck, Wallet } from 'lucide-react';
import { api, download, newIdempotencyKey } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useConfig } from '../../lib/branding';
import { failureReasonLabel, historyLabel } from '../../lib/labels';
import { orderWhatsAppMessage } from '../../lib/whatsapp';
import { WhatsAppButton } from '../../components/WhatsApp';
import { t } from '../../i18n';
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
      toast.success(t('orders.paymentSubmitted'));
      qc.invalidateQueries({ queryKey: ['customer-order', String(order.id)] });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('orders.submitPaymentTitle')}
      description={t('orders.submitPaymentDesc', { order: order.orderNumber, amount: formatMoney(order.outstanding) })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>
            {t('orders.submitForVerification')}
          </Button>
        </>
      }
    >
      {order.paymentMethod.instructions && (
        <Alert tone="info" className="mb-4" title={t('orders.payingWith', { method: order.paymentMethod.name })}>
          <span className="whitespace-pre-line">{order.paymentMethod.instructions}</span>
        </Alert>
      )}
      <div className="space-y-3">
        <Field label={t('orders.amountPaid')} required>
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />
        </Field>
        <Field label={t('orders.transactionRef')} required={order.paymentMethod.requiresReference} hint={t('orders.transactionRefHint')}>
          <Input value={ref} onChange={(e) => setRef(e.target.value)} />
        </Field>
        <Field label={t('orders.payerPhone')}>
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
      toast.success(t('orders.cancelled'));
      setCancel(false);
      qc.invalidateQueries({ queryKey: ['customer-order', id] });
    },
    onError: toast.error,
  });
  const { user } = useAuth();
  const { company } = useConfig();
  const confirmDeliveryM = useMutation({
    mutationFn: () => api.post(`/customer/orders/${id}/confirm-delivery`),
    onSuccess: () => {
      toast.success(t('orders.receiptConfirmed'));
      qc.invalidateQueries({ queryKey: ['customer-order', id] });
    },
    onError: toast.error,
  });
  const markSent = () => {
    void api.post(`/customer/orders/${id}/whatsapp`).then(() => qc.invalidateQueries({ queryKey: ['customer-order', id] })).catch(() => undefined);
  };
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
            <ArrowLeft className="size-4" /> {t('nav.myOrders')}
          </Link>
        }
        title={<span className="flex flex-wrap items-center gap-2">{t('orders.orderN', { n: o.orderNumber })} <OrderStatusBadge status={o.status} /></span>}
        subtitle={t('orders.placedOn', { date: fmtDateTime(o.createdAt) })}
        actions={
          <>
            <Button variant="secondary" icon={Download} onClick={() => download(`/customer/orders/${o.id}/invoice`, `${o.orderNumber}.pdf`).catch(toast.error)}>
              {o.paymentStatus === 'PAID' ? t('orders.receipt') : t('orders.invoice')}
            </Button>
            {canPay && (
              <Button icon={Wallet} onClick={() => setPay(true)}>
                {t('orders.submitPayment')}
              </Button>
            )}
            {canCancel && (
              <Button variant="ghost" className="text-red-600" onClick={() => setCancel(true)}>
                {t('orders.cancelOrder')}
              </Button>
            )}
          </>
        }
      />

      {sp.get('placed') && (
        <Alert tone="success" title={t('orders.thankYou', { n: o.orderNumber })}>
          {t('orders.thankYouBody')}
          {!o.paymentMethod.payOnDelivery && ` ${t('orders.thankYouPay')}`}
        </Alert>
      )}

      {!['CANCELLED', 'REJECTED'].includes(o.status) && company.whatsapp && (
        <Card className={o.whatsappSentAt ? 'p-4' : 'border-[#25D366] p-5 ring-1 ring-[#25D366]/40'}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#25D366]/15 text-[#128C4A]">
                <MessageCircle className="size-5" />
              </span>
              <div>
                <p className="text-sm font-semibold text-ink-900">{o.whatsappSentAt ? t('orders.whatsappSentTitle') : t('orders.whatsappSendTitle')}</p>
                <p className="mt-0.5 text-sm text-ink-600">{o.whatsappSentAt ? t('orders.whatsappSentBody', { date: fmtDateTime(o.whatsappSentAt) }) : t('orders.whatsappSendBody')}</p>
              </div>
            </div>
            <WhatsAppButton
              phone={company.whatsapp}
              message={orderWhatsAppMessage(o, user?.customer?.displayName ?? user?.fullName)}
              label={o.whatsappSentAt ? t('orders.whatsappOpenAgain') : t('orders.whatsappSend')}
              variant={o.whatsappSentAt ? 'outline' : 'solid'}
              size={o.whatsappSentAt ? 'md' : 'lg'}
              onClick={markSent}
              className="shrink-0"
            />
          </div>
        </Card>
      )}

      {o.status === 'DELIVERED' && !o.customerConfirmedDeliveryAt && (
        <Alert tone="info" title={t('orders.confirmReceiptTitle')}>
          <p>{t('orders.confirmReceiptBody')}</p>
          <Button size="sm" className="mt-2" icon={CheckCircle2} loading={confirmDeliveryM.isPending} onClick={() => confirmDeliveryM.mutate()}>
            {t('orders.confirmReceipt')}
          </Button>
        </Alert>
      )}

      <Card className="p-5">
        <OrderProgress status={o.status} />
        {o.status === 'REJECTED' && o.rejectionReason && <p className="mt-3 text-sm text-ink-600">{t('orders.reason', { reason: o.rejectionReason })}</p>}
        {o.status === 'CANCELLED' && o.cancellationReason && <p className="mt-3 text-sm text-ink-600">{t('orders.reason', { reason: o.cancellationReason })}</p>}
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title={t('orders.items')} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-ink-50 text-xs text-ink-500">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">{t('orders.product')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('orders.qty')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('orders.unitPrice')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('orders.weight')}</th>
                    <th className="px-4 py-2 text-right font-medium">{t('orders.amount')}</th>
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
                [t('orders.totalCylinders'), o.totalQuantity],
                [t('orders.totalWeight'), formatWeight(o.totalWeightKg)],
                [t('orders.subtotal'), formatMoney(o.subtotal)],
                [t('orders.deliveryFee'), formatMoney(o.deliveryFee)],
              ].map(([k, v]) => (
                <div key={k as string} className="flex justify-between text-ink-600">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
              <div className="flex justify-between pt-1 text-base font-semibold">
                <dt>{t('orders.total')}</dt>
                <dd>{formatMoney(o.total)}</dd>
              </div>
              <div className="flex justify-between text-emerald-700">
                <dt>{t('orders.paidVerified')}</dt>
                <dd>{formatMoney(o.amountPaid)}</dd>
              </div>
              <div className="flex justify-between font-medium">
                <dt>{t('orders.balance')}</dt>
                <dd>{formatMoney(o.outstanding)}</dd>
              </div>
            </dl>
          </Card>

          <Card>
            <CardHeader title={t('orders.payments')} subtitle={<span className="inline-flex items-center gap-2">{o.paymentMethod.name} · <PaymentStatusBadge status={o.paymentStatus} /></span>} icon={Wallet} />
            {o.payments.length ? (
              <ul className="divide-y divide-ink-100">
                {o.payments.map((p: any) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                    <div>
                      <p className="tabular font-medium">{formatMoney(p.amount)}</p>
                      <p className="text-xs text-ink-500">
                        {p.reference} · {p.method}
                        {p.providerReference && ` · ${t('orders.ref', { ref: p.providerReference })}`} · {fmtDateTime(p.paidAt)}
                      </p>
                      {p.failureReason && <p className="text-xs text-red-600">{p.failureReason}</p>}
                    </div>
                    <PaymentRecordBadge status={p.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-5 text-sm text-ink-500">{o.paymentMethod.payOnDelivery ? t('orders.payOnDelivery') : t('dashboard.noPayments')}</p>
            )}
          </Card>

          <Card>
            <CardHeader title={t('history.title')} subtitle={t('history.subtitle')} />
            <ol className="space-y-3 px-4 py-4">
              {[...o.statusHistory].reverse().map((h: any) => (
                <li key={h.id} className="flex gap-3 text-sm">
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${h.field === 'WHATSAPP' ? 'bg-[#25D366]' : h.field === 'PAYMENT' ? 'bg-emerald-500' : h.field === 'CUSTOMER' ? 'bg-accent' : 'bg-brand'}`} />
                  <div>
                    <p className="font-medium">{historyLabel(h)}</p>
                    <p className="text-xs text-ink-500">
                      {fmtDateTime(h.createdAt)}
                      {['WHATSAPP', 'CUSTOMER'].includes(h.field) ? ` · ${t('history.byYou')}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title={t('orders.delivery')} icon={MapPin} />
            <div className="space-y-3 p-4 text-sm">
              <p className="font-medium">{o.deliveryAddressLine}</p>
              {o.deliveryLandmark && <p className="text-ink-600">{o.deliveryLandmark}</p>}
              <p className="text-ink-600">{o.preferredDate ? `${fmtDate(o.preferredDate)} · ${fmtWindow(o.preferredWindowStart, o.preferredWindowEnd)}` : t('orders.deliveryEarliest')}</p>
              {o.deliveryInstructions && <p className="rounded-lg bg-ink-50 p-2 text-xs text-ink-600">“{o.deliveryInstructions}”</p>}
            </div>
            <MapView markers={[{ id: 'd', lat: Number(o.latitude), lng: Number(o.longitude), color: '#e8591a' }]} className="h-48 border-t border-ink-100" />
          </Card>

          {o.delivery && (
            <Card>
              <CardHeader title={t('orders.yourDelivery')} icon={Truck} actions={<DeliveryStatusBadge status={o.delivery.status} />} />
              <div className="p-4">
                <DL
                  cols={1}
                  items={[
                    [t('orders.scheduled'), `${fmtDate(o.delivery.plannedDate)}${o.delivery.plannedArrival ? ` · ${t('orders.estArrival', { time: o.delivery.plannedArrival })}` : ''}`],
                    [t('orders.driver'), o.delivery.driver?.name ?? t('orders.toBeAssigned')],
                    [t('orders.truck'), o.delivery.truck?.registrationNumber],
                  ]}
                />
                {o.delivery.driver?.phone && (
                  <a href={`tel:${o.delivery.driver.phone}`} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand">
                    <Phone className="size-4" /> {t('orders.callDriver')}
                  </a>
                )}
                <p className="mt-3 text-xs text-ink-500">{t('orders.arrivalEstimate')}</p>
              </div>
            </Card>
          )}

          {o.proofOfDelivery && (
            <Card>
              <CardHeader title={o.proofOfDelivery.status === 'DELIVERED' ? t('orders.proofOfDelivery') : t('orders.deliveryAttempt')} icon={CheckCircle2} />
              <div className="space-y-2 p-4 text-sm">
                <p>{fmtDateTime(o.proofOfDelivery.completedAt)}</p>
                {o.proofOfDelivery.recipientName && <p>{t('orders.receivedBy', { name: o.proofOfDelivery.recipientName })}</p>}
                {o.proofOfDelivery.failureReason && <p className="text-red-700">{failureReasonLabel(o.proofOfDelivery.failureReason)}</p>}
                {o.proofOfDelivery.signaturePath && <img src={o.proofOfDelivery.signaturePath} alt={t('orders.signature')} className="h-20 rounded border border-ink-200 bg-white" />}
              </div>
            </Card>
          )}
        </div>
      </div>

      {canPay && <PaymentModal order={o} open={pay} onClose={() => setPay(false)} />}
      <ConfirmDialog
        open={cancel}
        onClose={() => setCancel(false)}
        title={t('orders.cancelTitle')}
        description={t('orders.cancelBody')}
        reasonLabel={t('orders.cancelReason')}
        reasonRequired
        tone="danger"
        confirmLabel={t('orders.cancelOrder')}
        loading={cancelM.isPending}
        onConfirm={(r) => cancelM.mutate(r)}
      />
    </div>
  );
}
