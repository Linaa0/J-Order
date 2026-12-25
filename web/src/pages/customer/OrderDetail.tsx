import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Clock, Download, MapPin, Phone, Store, TriangleAlert, Truck, Wallet } from 'lucide-react';
import { CUSTOMER_STATUS_LABELS, PAYMENT_STATUS_LABELS, PROBLEM_CATEGORY_LABELS, PROBLEM_REPORT_DAYS, findWay } from '@jgo/shared';
import { useConfig } from '../../lib/branding';
import { ReportProblemModal, useRefreshAll } from '../../components/orderActions';
import { api, download, newIdempotencyKey } from '../../lib/api';
import { fmtDate, fmtDateTime, fmtWindow, formatMoney, formatWeight } from '../../lib/format';
import { MapView } from '../../components/MapView';
import { OrderStatusBadge, PaymentRecordBadge, PaymentStatusBadge } from '../../components/status';
import { Alert, Button, Card, CardHeader, ConfirmDialog, cx, ErrorState, Field, Input, LoadingBlock, Modal, PageHeader, useToast } from '../../components/ui';
import { OrderProgress } from './OrderProgress';
import { WhatsAppButton } from '../../components/WhatsApp';
import { orderWhatsAppMessage } from '../../lib/whatsapp';
import { whatsappLink } from '@jgo/shared';
import { t } from '../../lib/i18n';

function PaymentModal({ order, open, onClose }: { order: any; open: boolean; onClose: () => void }) {
  const refresh = useRefreshAll();
  const toast = useToast();
  const [amount, setAmount] = useState(order.outstanding);
  const [ref, setRef] = useState('');
  const [phone, setPhone] = useState('');
  const [key] = useState(newIdempotencyKey);
  const m = useMutation({
    mutationFn: () => api.post(`/customer/orders/${order.id}/payments`, { amount, providerReference: ref || null, payerPhone: phone || null, idempotencyKey: key }),
    onSuccess: () => {
      toast.success(t('Payment sent. Our finance team will confirm it shortly.'));
      refresh();
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('I have paid')}
      description={t('Order {order} · {amount} to pay', { order: order.orderNumber, amount: formatMoney(order.outstanding) })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>{t('Send payment details')}</Button>
        </>
      }
    >
      {order.paymentMethod.instructions && (
        <Alert tone="info" className="mb-4" title={t('Paying with {method}', { method: t(order.paymentMethod.name) })}>
          <span className="whitespace-pre-line">{t(order.paymentMethod.instructions)}</span>
        </Alert>
      )}
      <div className="space-y-3">
        <Field label={t('Amount paid (RWF)')} required>
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />
        </Field>
        <Field label={t('Transaction reference')} required={order.paymentMethod.requiresReference} hint={t('The ID in your Mobile Money or bank confirmation message')}>
          <Input value={ref} onChange={(e) => setRef(e.target.value)} />
        </Field>
        <Field label={t('Phone number used to pay')}>
          <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}


/** What is happening with the order right now, and what the customer can do. */
function NowPanel({ o, onPay, onReport }: { o: any; onPay: () => void; onReport: () => void }) {
  const toast = useToast();
  const refresh = useRefreshAll();
  const { deliveryWays, company } = useConfig();
  const [confirming, setConfirming] = useState(false);
  const received = useMutation({
    mutationFn: () => api.post(`/customer/orders/${o.id}/received`, {}),
    onSuccess: () => {
      toast.success(t('Thank you for confirming. Enjoy your gas!'));
      setConfirming(false);
      refresh();
    },
    onError: toast.error,
  });
  const declared = o.payments.some((p: any) => p.status === 'PENDING_VERIFICATION');
  const owes = Number(o.outstanding) > 0;
  const way = findWay(deliveryWays, o.deliveryWay);
  const openProblem = o.problems.filter((p: any) => !p.resolvedAt).at(-1);
  const lastResolved = o.problems.filter((p: any) => p.resolvedAt).at(-1);
  const deliveredAt = o.deliveredAt ? new Date(o.deliveredAt).getTime() : null;
  const canReportAfter = o.status === 'DELIVERED' && deliveredAt && Date.now() - deliveredAt < PROBLEM_REPORT_DAYS * 86_400_000;

  let icon = Clock;
  let tone = 'bg-ink-50';
  let title = '';
  let body: React.ReactNode = null;
  let actions: React.ReactNode = null;
  const payBtn = owes && !declared && o.status !== 'CANCELLED' && (
    <Button icon={Wallet} onClick={onPay}>{t('I have paid')}</Button>
  );

  switch (o.status) {
    case 'NEW':
      title = t('We have your order');
      body = <>{t('Our sales team is checking it and choosing how it will reach you.')}{' '}{owes && !declared && t('You can pay now to save time.')}</>;
      actions = payBtn;
      break;
    case 'AWAITING_PAYMENT':
      icon = Wallet;
      tone = 'bg-amber-50';
      title = declared ? t('Payment received, being confirmed') : t('Please pay {amount}', { amount: formatMoney(o.outstanding) });
      body = declared ? (
        t('Our finance team is checking your payment. Your order goes to our store as soon as it is confirmed.')
      ) : (
        <>{way ? t('Your order is accepted and will come by {way}.', { way: way.label }) : t('Your order is accepted.')}{' '}{t('Pay with {method}, then tap “I have paid” and enter the transaction reference.', { method: t(o.paymentMethod.name) })}{o.paymentMethod.instructions && <span className="mt-2 block rounded-lg bg-white/70 p-2.5 whitespace-pre-line text-ink-700">{o.paymentMethod.instructions}</span>}
        </>
      );
      actions = payBtn;
      break;
    case 'READY_AT_STORE':
      icon = Store;
      tone = 'bg-sky-50';
      title = t('Paid. Your gas is ready at our store');
      body = way ? t('It leaves with the next {way} trip. We will send you the driver’s name and number when it does.', { way: way.label }) : t('It leaves with the next trip. We will send you the driver’s name and number when it does.');
      break;
    case 'ON_THE_WAY':
      icon = Truck;
      tone = 'bg-emerald-50';
      title = t('Your gas is on the way');
      body = o.handover ? (
        <span className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
          <span>
            <span className="block text-xs text-ink-500">{t('Driver')}</span>
            <b className="text-[15px] text-ink-900">{o.handover.driverName}</b>
            {o.handover.vehiclePlate && <span className="text-ink-600"> · {o.handover.vehiclePlate}</span>}
          </span>
          <a href={`tel:${o.handover.driverPhone}`} className="focus-ring inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-brand shadow-sm ring-1 ring-ink-200">
            <Phone className="size-4" />{' '}{t('Call {phone}', { phone: o.handover.driverPhone })}
          </a>
        </span>
      ) : (
        'A driver has picked it up from our store.'
      );
      actions = (
        <>
          <Button icon={CheckCircle2} onClick={() => setConfirming(true)}>{t('I received my gas')}</Button>
          <Button variant="ghost" icon={TriangleAlert} className="text-red-600 hover:bg-red-50" onClick={onReport}>{t('Report a problem')}</Button>
        </>
      );
      break;
    case 'DELIVERED':
      icon = CheckCircle2;
      tone = 'bg-emerald-50';
      title = t('Received. Thank you!');
      body = <>{o.deliveredAt ? t('You confirmed this delivery on {date}.', { date: fmtDateTime(o.deliveredAt) }) : t('You confirmed this delivery.')}{canReportAfter && ` ${t('Something not right? You can still tell us within {n} days.', { n: PROBLEM_REPORT_DAYS })}`}</>;
      actions = canReportAfter && (
        <Button variant="ghost" size="sm" icon={TriangleAlert} className="text-red-600 hover:bg-red-50" onClick={onReport}>{t('Report a problem')}</Button>
      );
      break;
    case 'PROBLEM_REPORTED':
      icon = TriangleAlert;
      tone = 'bg-red-50';
      title = t('We are looking into your report');
      body = (
        <>{company.phone ? t('Our sales team has your report and will contact you, or call us on {phone}.', { phone: company.phone }) : t('Our sales team has your report and will contact you.')}
          {openProblem && (
            <span className="mt-2 block rounded-lg bg-white/70 p-2.5 text-ink-700">
              <b>{t(PROBLEM_CATEGORY_LABELS[openProblem.category as keyof typeof PROBLEM_CATEGORY_LABELS])}</b>: {openProblem.description}
            </span>
          )}
        </>
      );
      break;
    case 'RESOLVED':
      icon = CheckCircle2;
      tone = 'bg-emerald-50';
      title = t('Your problem was resolved');
      body = lastResolved?.resolution;
      break;
    default:
      return null;
  }
  const Icon = icon;
  return (
    <div className={cx('rounded-xl p-4 sm:p-5', tone)}>
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-brand shadow-sm">
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[17px] font-bold tracking-tight text-ink-900">{title}</p>
          {body && <div className="mt-1 text-sm text-ink-700">{body}</div>}
          {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('Did your gas arrive as ordered?')}
        description={t('Confirm only once you have the cylinders. If anything is missing, damaged or leaking, report a problem instead.')}
        confirmLabel={t('Yes, I received it')}
        loading={received.isPending}
        onConfirm={() => received.mutate()}
      />
    </div>
  );
}

export default function CustomerOrderDetail() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const refresh = useRefreshAll();
  const toast = useToast();
  const [pay, setPay] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [reporting, setReporting] = useState(false);
  const { company } = useConfig();
  const q = useQuery({ queryKey: ['customer-order', id], queryFn: () => api.get(`/customer/orders/${id}`), refetchInterval: 60_000 });
  const markSent = () => void api.post(`/customer/orders/${id}/whatsapp`).then(() => q.refetch()).catch(() => undefined);
  const cancelM = useMutation({
    mutationFn: (reason: string) => api.post(`/customer/orders/${id}/cancel`, { reason }),
    onSuccess: () => {
      toast.success(t('Order cancelled'));
      setCancel(false);
      refresh();
    },
    onError: toast.error,
  });
  if (q.isLoading) return <LoadingBlock rows={8} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data.order;
  const canCancel = o.status === 'NEW';
  const canPay = Number(o.outstanding) > 0 && o.status !== 'CANCELLED';

  return (
    <div className="space-y-5">
      <PageHeader
        back={
          <Link to="/app/orders" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800">
            <ArrowLeft className="size-4" />{' '}{t('My orders')}</Link>
        }
        title={<span className="flex flex-wrap items-center gap-2">{t('Order')}{' '}{o.orderNumber} <OrderStatusBadge status={o.status} customer /></span>}
        subtitle={t('Placed {date}', { date: fmtDateTime(o.createdAt) })}
        actions={
          <>
            <Button variant="secondary" icon={Download} onClick={() => download(`/customer/orders/${o.id}/invoice`, `${o.orderNumber}.pdf`).catch(toast.error)}>
              {o.paymentStatus === 'PAID' ? t('Receipt') : t('Invoice')}
            </Button>
            {canCancel && (
              <Button variant="ghost" className="text-red-600" onClick={() => setCancel(true)}>{t('Cancel order')}</Button>
            )}
          </>
        }
      />

      {sp.get('placed') && (
        <Alert tone="success" title={t('Thank you! Your order number is {order}.', { order: o.orderNumber })}>{t('We will send you a message at each step: when sales accepts it, when payment is confirmed, and when it leaves with a driver.')}</Alert>
      )}

      {['NEW', 'AWAITING_PAYMENT'].includes(o.status) && whatsappLink(company.whatsapp || company.phone) && (
        <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm">
            <p className="font-semibold text-ink-900">{o.whatsappSentAt ? t('You sent this order to us on WhatsApp on {date}.', { date: fmtDateTime(o.whatsappSentAt) }) : t('Want a quicker answer? Send this order to us on WhatsApp.')}</p>
            <p className="text-ink-600">{t('WhatsApp opens with the order details written for you. Just press send.')}</p>
          </div>
          <WhatsAppButton
            href={whatsappLink(company.whatsapp || company.phone, orderWhatsAppMessage(o, o.customer?.displayName))}
            label={o.whatsappSentAt ? t('Send again on WhatsApp') : t('Send on WhatsApp')}
            onClick={markSent}
          />
        </Card>
      )}

      <Card className="space-y-5 p-4 sm:p-5">
        <OrderProgress status={o.status} />
        {o.status === 'CANCELLED' && (o.cancellationReason || o.rejectionReason) && <p className="text-sm text-ink-600">{t('Reason: {value}', { value: o.cancellationReason ?? o.rejectionReason })}</p>}
        <NowPanel o={o} onPay={() => setPay(true)} onReport={() => setReporting(true)} />
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="min-w-0 space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title={t('Items')} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-ink-50 text-xs text-ink-500">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">{t('Product')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('Qty')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('Unit price')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('Weight')}</th>
                    <th className="px-4 py-2 text-right font-medium">{t('Amount')}</th>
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
                  <dt>{t(k as string)}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
              <div className="flex justify-between pt-1 text-base font-semibold">
                <dt>{t('Total')}</dt>
                <dd>{formatMoney(o.total)}</dd>
              </div>
              <div className="flex justify-between text-emerald-700">
                <dt>{t('Paid (confirmed)')}</dt>
                <dd>{formatMoney(o.amountPaid)}</dd>
              </div>
              <div className="flex justify-between font-medium">
                <dt>{t('Balance')}</dt>
                <dd>{formatMoney(o.outstanding)}</dd>
              </div>
            </dl>
          </Card>

          <Card>
            <CardHeader title={t('Payments')} subtitle={<span className="inline-flex items-center gap-2">{t(o.paymentMethod.name)} · <PaymentStatusBadge status={o.paymentStatus} /></span>} icon={Wallet} />
            {o.payments.length ? (
              <ul className="divide-y divide-ink-100">
                {o.payments.map((p: any) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                    <div>
                      <p className="tabular font-medium">{formatMoney(p.amount)}</p>
                      <p className="text-xs text-ink-500">
                        {p.reference} · {t(p.method)}
                        {p.providerReference && ` · ${t('ref {ref}', { ref: p.providerReference })}`} · {fmtDateTime(p.paidAt)}
                      </p>
                      {p.failureReason && <p className="text-xs text-red-600">{p.failureReason}</p>}
                    </div>
                    <PaymentRecordBadge status={p.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-5 text-sm text-ink-500">{t('No payments yet.')}</p>
            )}
          </Card>

          <Card>
            <CardHeader title={t('Order history')} />
            <ol className="space-y-3 px-4 py-4">
              {[...o.statusHistory].reverse().map((h: any) => (
                <li key={h.id} className="flex gap-3 text-sm">
                  <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" />
                  <div>
                    <p className="font-medium">
                      {h.field === 'PAYMENT'
                        ? t('Payment: {status}', { status: t(PAYMENT_STATUS_LABELS[h.toValue as keyof typeof PAYMENT_STATUS_LABELS] ?? h.toValue) })
                        : t(CUSTOMER_STATUS_LABELS[h.toValue as keyof typeof CUSTOMER_STATUS_LABELS]) ?? h.toValue}
                    </p>
                    <p className="text-xs text-ink-500">{fmtDateTime(h.createdAt)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="min-w-0 space-y-5">
          <Card>
            <CardHeader title={t('Delivery')} icon={MapPin} />
            <div className="space-y-3 p-4 text-sm">
              <p className="font-medium">{o.deliveryAddressLine}</p>
              {o.deliveryLandmark && <p className="text-ink-600">{o.deliveryLandmark}</p>}
              <p className="text-ink-600">{o.preferredDate ? `${fmtDate(o.preferredDate)} · ${fmtWindow(o.preferredWindowStart, o.preferredWindowEnd)}` : t('Earliest available delivery')}</p>
              {o.deliveryInstructions && <p className="rounded-lg bg-ink-50 p-2 text-xs text-ink-600">“{o.deliveryInstructions}”</p>}
            </div>
            <MapView markers={[{ id: 'd', lat: Number(o.latitude), lng: Number(o.longitude), color: '#e2231a' }]} className="h-48 border-t border-ink-100" />
          </Card>

          {o.problems.length > 0 && (
            <Card>
              <CardHeader title={t('Your reports')} icon={TriangleAlert} />
              <ul className="divide-y divide-ink-100 text-sm">
                {o.problems.map((p: any) => (
                  <li key={p.id} className="space-y-1 px-4 py-3">
                    <p className="font-semibold">{t(PROBLEM_CATEGORY_LABELS[p.category as keyof typeof PROBLEM_CATEGORY_LABELS])}</p>
                    <p className="text-ink-600">{p.description}</p>
                    <p className="text-xs text-ink-500">{fmtDateTime(p.createdAt)}</p>
                    {p.resolution ? (
                      <p className="rounded-md bg-emerald-50 px-2.5 py-1.5 text-emerald-900">
                        {p.outcome === 'REDELIVER' ? t('We are delivering again: ') : t('Resolved: ')}
                        {p.resolution}
                      </p>
                    ) : (
                      <p className="text-xs font-medium text-amber-700">{t('Our sales team is following this up.')}</p>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      {canPay && <PaymentModal order={o} open={pay} onClose={() => setPay(false)} />}
      {reporting && <ReportProblemModal order={o} open onClose={() => setReporting(false)} />}
      <ConfirmDialog
        open={cancel}
        onClose={() => setCancel(false)}
        title={t('Cancel this order?')}
        description={t('You can cancel until our sales team accepts the order.')}
        reasonLabel={t('Why are you cancelling?')}
        reasonRequired
        tone="danger"
        confirmLabel={t('Cancel order')}
        loading={cancelM.isPending}
        onConfirm={(r) => cancelM.mutate(r)}
      />
    </div>
  );
}
