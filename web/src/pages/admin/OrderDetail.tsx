import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Download,
  FileClock,
  MapPin,
  MessageSquare,
  Phone,
  Printer,
  ShieldCheck,
  Store,
  TriangleAlert,
  Truck,
  Wallet,
} from 'lucide-react';
import { ORDER_STATUS_LABELS, PAYMENT_STATUS_LABELS, PROBLEM_CATEGORY_LABELS, DELIVERY_AREA_LABELS, DELIVERY_WAY_EDITABLE, STAFF_CANCELLABLE, type OrderStatus } from '@jgo/shared';
import { api, download } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { displayEmail, fmtDate, fmtDateTime, fmtWindow, formatMoney, formatWeight } from '../../lib/format';
import { MapView } from '../../components/MapView';
import { DeliveryWayBadge, OrderStatusBadge, PaymentRecordBadge, PaymentStatusBadge } from '../../components/status';
import { FlowSteps, NextStep } from '../../components/flow';
import {
  AcceptPanel,
  CancelOrderButton,
  ConfirmReceivedButton,
  RecordPaymentModal,
  ReportProblemModal,
  ResolveProblemForm,
  VerifyPaymentButtons,
} from '../../components/orderActions';
import { Alert, Badge, Button, Card, CardHeader, DL, ErrorState, Input, LoadingBlock, PageHeader, useToast } from '../../components/ui';
import { t, tn } from '../../lib/i18n';
import { WhatsAppButton } from '../../components/WhatsApp';
import { customerUpdateLink } from '../../lib/whatsapp';
import { localizeNote } from '../../lib/notes';

function Timeline({ items }: { items: { id: any; title: React.ReactNode; meta: React.ReactNode; tone?: string }[] }) {
  if (!items.length) return <p className="px-4 py-5 text-sm text-ink-500">{t('Nothing recorded yet.')}</p>;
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
  const [payOpen, setPayOpen] = useState(false);
  const [note, setNote] = useState('');
  const [reporting, setReporting] = useState(false);
  const q = useQuery({ queryKey: ['admin-order', id], queryFn: () => api.get(`/admin/orders/${id}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-order', id] });
  const addNote = useMutation({
    mutationFn: () => api.post(`/admin/orders/${id}/notes`, { body: note }),
    onSuccess: () => {
      setNote('');
      refresh();
    },
    onError: toast.error,
  });
  if (q.isLoading) return <LoadingBlock rows={10} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data.order;
  const status = o.status as OrderStatus;
  const canCancel = STAFF_CANCELLABLE.includes(status) && can('orders.cancel');
  const statusTimeline = o.statusHistory.map((h: any) => ({
    id: h.id,
    title:
      h.field === 'STATUS' ? (
        <span>{t(ORDER_STATUS_LABELS[h.toValue as OrderStatus]) ?? h.toValue}</span>
      ) : h.field === 'PAYMENT' ? (
        <span>{t('Payment: {value}', { value: t(PAYMENT_STATUS_LABELS[h.toValue as keyof typeof PAYMENT_STATUS_LABELS]) ?? h.toValue })}</span>
      ) : (
        <span>{t('Delivery way: {toValue}', { toValue: h.toValue })}</span>
      ),
    meta: (
      <>
        {fmtDateTime(h.createdAt)} · {h.actor ?? t('System')}
        {h.reason && <span className="block text-ink-600">{localizeNote(h.reason)}</span>}
      </>
    ),
    tone: h.field === 'PAYMENT' ? 'bg-emerald-500' : h.field === 'DELIVERY_WAY' ? 'bg-sky-500' : ['CANCELLED', 'PROBLEM_REPORTED'].includes(h.toValue) ? 'bg-red-500' : 'bg-brand',
  }));

  return (
    <div className="space-y-5">
      <PageHeader
        back={
          <Link to="/admin/orders" className="no-print mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800">
            <ArrowLeft className="size-4" />{' '}{t('All orders')}</Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            {o.orderNumber} <OrderStatusBadge status={o.status} /> <PaymentStatusBadge status={o.paymentStatus} />
          </span>
        }
        subtitle={`${o.customer.displayName} · ${t('placed {when}', { when: fmtDateTime(o.createdAt) })}${o.reviewedBy ? ` · ${t('accepted by {name}', { name: o.reviewedBy })}` : ''}`}
        actions={
          <>
            {canCancel && <CancelOrderButton order={o} />}
            <Button variant="secondary" icon={Download} onClick={() => download(`/admin/orders/${o.id}/invoice`, `${o.orderNumber}.pdf`).catch(toast.error)}>{t('Invoice')}</Button>
            <Button variant="secondary" icon={Printer} onClick={() => window.print()}>{t('Print')}</Button>
          </>
        }
      />

      <Card className="p-4 sm:p-5">
        <FlowSteps status={status} />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <NextStep status={status} />
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-600">
            <span className="font-semibold text-ink-800">{t(DELIVERY_AREA_LABELS[o.deliveryArea as 'KIGALI'])}</span>
            <DeliveryWayBadge way={o.deliveryWay} />
            <span className="tabular">{formatWeight(o.totalWeightKg)}</span>
          </div>
        </div>
      </Card>

      <Card className="no-print flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-ink-600">
          {o.whatsappSentAt ? t('The customer sent this order on WhatsApp on {date}.', { date: fmtDateTime(o.whatsappSentAt) }) : t('Send the customer the latest status of this order on WhatsApp.')}
        </p>
        <WhatsAppButton
          href={customerUpdateLink(o.deliveryContactPhone || o.customer.phone, o, o.customer.contactPerson || o.customer.displayName, t(ORDER_STATUS_LABELS[status]), t(PAYMENT_STATUS_LABELS[o.paymentStatus as keyof typeof PAYMENT_STATUS_LABELS]))}
          label={t('Message the customer on WhatsApp')}
        />
      </Card>

      {status === 'NEW' && can('orders.accept') && (
        <Card className="border-amber-200 p-4 sm:p-5">
          <h2 className="mb-3 text-[15px] font-bold text-ink-900">{t('Accept this order')}</h2>
          <AcceptPanel order={o} />
        </Card>
      )}
      {status === 'AWAITING_PAYMENT' && (
        <Alert tone="warning" title={t('Waiting for Finance')}>
          {t('{outstanding} still to pay by {name}. The order goes to the store as soon as the full amount is confirmed.', { outstanding: formatMoney(o.outstanding), name: t(o.paymentMethod.name) })}</Alert>
      )}
      {(status === 'AWAITING_PAYMENT' || status === 'READY_AT_STORE') && !o.handover && (
        <Alert tone="info" title={t('Not on a trip yet')}>{t('Sales decides which orders leave together.')}{' '}<Link className="font-semibold underline" to="/admin/sales?tab=trips">{t('Plan trips')}</Link>
        </Alert>
      )}
      {status === 'READY_AT_STORE' && o.handover?.status === 'PLANNED' && (
        <Alert tone="info" title={t('Paid and planned on {trip}', { trip: o.handover.reference })}>{t('The storekeeper hands the trip to a driver once every order in it is paid.')}{' '}<Link className="font-semibold underline" to="/admin/store">{t('Open the store')}</Link>
        </Alert>
      )}
      {status === 'ON_THE_WAY' && can('orders.confirm_delivery') && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="text-sm text-ink-600">{t('Waiting for the customer to confirm. If they call you instead, record it here.')}</p>
          <div className="flex flex-wrap gap-2">
            <ConfirmReceivedButton order={o} />
            <Button variant="ghost" icon={TriangleAlert} className="text-red-600 hover:bg-red-50" onClick={() => setReporting(true)}>{t('Record a problem')}</Button>
          </div>
        </Card>
      )}
      {status === 'DELIVERED' && can('orders.problems') && (
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" icon={TriangleAlert} className="text-red-600 hover:bg-red-50" onClick={() => setReporting(true)}>{t('Customer called about a problem')}</Button>
        </div>
      )}
      {status === 'CANCELLED' && <Alert tone="warning" title={t('Cancelled')}>{o.cancellationReason ?? o.rejectionReason}</Alert>}

      {o.problems.length > 0 && (
        <Card>
          <CardHeader title={t('Problems reported')} icon={TriangleAlert} />
          <ul className="divide-y divide-ink-100">
            {o.problems.map((p: any) => (
              <li key={p.id} className="space-y-1.5 px-4 py-3 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {t(PROBLEM_CATEGORY_LABELS[p.category as keyof typeof PROBLEM_CATEGORY_LABELS])}
                  {p.resolvedAt ? <Badge tone="green">{p.outcome === 'REDELIVER' ? t('Delivered again') : t('Resolved')}</Badge> : <Badge tone="red">{t('Open')}</Badge>}
                  <span className="font-normal text-ink-500">{fmtDateTime(p.createdAt)} · {p.reportedBy ?? t('customer')}</span>
                </p>
                <p className="whitespace-pre-line text-ink-700">{p.description}</p>
                {p.resolution && (
                  <p className="rounded-md bg-emerald-50 px-2.5 py-1.5 text-emerald-900">
                    {p.resolution} <span className="text-xs text-emerald-800/80">· {p.resolvedBy} · {fmtDateTime(p.resolvedAt)}</span>
                  </p>
                )}
              </li>
            ))}
          </ul>
          {status === 'PROBLEM_REPORTED' && can('orders.problems') && (
            <div className="border-t border-ink-100 p-4">
              <ResolveProblemForm order={o} />
            </div>
          )}
        </Card>
      )}
      {o.customer.verificationStatus !== 'VERIFIED' && status === 'NEW' && (
        <Alert tone="info" title={t('Customer not verified yet')}>{t('Check the customer\'s name and TIN before accepting.')}{' '}<Link className="font-medium underline" to={`/admin/customers/${o.customer.id}`}>{t('Open customer')}</Link>
        </Alert>
      )}

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="min-w-0 space-y-5 xl:col-span-2">
          <div className="grid gap-5 md:grid-cols-2">
            <Card>
              <CardHeader title={t('Customer')} icon={ShieldCheck} actions={<Link to={`/admin/customers/${o.customer.id}`} className="text-xs font-medium text-brand hover:underline">{t('Profile')}</Link>} />
              <div className="p-4">
                <DL
                  items={[
                    ['Name', <span className="font-medium">{o.customer.displayName}</span>],
                    ['Type', o.customer.customerType === 'BUSINESS' ? t('Business') : t('Individual')],
                    ['TIN', o.customer.tin],
                    ['Purchase code', o.customer.purchaseCode],
                    ['Phone', o.customer.phone ? <a href={`tel:${o.customer.phone}`} className="text-brand">{o.customer.phone}</a> : null],
                    ['Email', displayEmail(o.customer.email)],
                    ['Contact person', o.customer.contactPerson],
                    ['Verification', o.customer.verificationStatus === 'VERIFIED' ? <Badge tone="green">{t('Verified')}</Badge> : <Badge tone="amber">{t('Unverified')}</Badge>],
                  ]}
                />
              </div>
            </Card>
            <Card className="overflow-hidden">
              <CardHeader title={t('Delivery address')} icon={MapPin} />
              <div className="space-y-1 p-4 text-sm">
                <p className="font-medium">{o.deliveryAddressLine}</p>
                <p className="text-ink-600">{[o.deliverySector, o.deliveryDistrict].filter(Boolean).join(', ')}</p>
                {o.deliveryLandmark && <p className="text-ink-600">{o.deliveryLandmark}</p>}
                <p className="text-ink-600">{t('Contact: {value}', { value: o.deliveryContactPhone ?? '—' })}</p>
                <p className="text-ink-600">{t('Requested:')}{' '}{o.preferredDate ? fmtDate(o.preferredDate) : t('Earliest')} · {fmtWindow(o.preferredWindowStart, o.preferredWindowEnd)}
                </p>
                {o.deliveryInstructions && <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900">{o.deliveryInstructions}</p>}
                <p className="tabular text-xs text-ink-400">
                  {Number(o.latitude).toFixed(5)}, {Number(o.longitude).toFixed(5)}
                </p>
              </div>
              <MapView markers={[{ id: 'o', lat: Number(o.latitude), lng: Number(o.longitude), color: '#e2231a' }]} className="no-print h-40 border-t border-ink-100" />
            </Card>
          </div>

          <Card>
            <CardHeader title={t('Products & price breakdown')} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-ink-50 text-[11px] text-ink-500 uppercase">
                  <tr>
                    <th className="px-4 py-2 text-left font-semibold">{t('Product')}</th>
                    <th className="px-3 py-2 text-left font-semibold">SKU</th>
                    <th className="px-3 py-2 text-right font-semibold">{t('Qty')}</th>
                    <th className="px-3 py-2 text-right font-semibold">{t('Unit price')}</th>
                    <th className="px-3 py-2 text-right font-semibold">{t('Unit weight')}</th>
                    <th className="px-3 py-2 text-right font-semibold">{t('Line weight')}</th>
                    <th className="px-4 py-2 text-right font-semibold">{t('Amount')}</th>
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
                    <td className="px-4 py-2 font-medium" colSpan={2}>{t('Totals')}</td>
                    <td className="px-3 py-2 text-right font-medium">{o.totalQuantity}</td>
                    <td />
                    <td />
                    <td className="px-3 py-2 text-right font-medium">{formatWeight(o.totalWeightKg)}</td>
                    <td className="px-4 py-2 text-right">{formatMoney(o.subtotal)}</td>
                  </tr>
                  <tr className="text-ink-600">
                    <td className="px-4 py-1" colSpan={6}>{t('Delivery fee')}</td>
                    <td className="px-4 py-1 text-right">{formatMoney(o.deliveryFee)}</td>
                  </tr>
                  <tr className="text-base font-semibold">
                    <td className="px-4 py-2" colSpan={6}>{t('Total')}</td>
                    <td className="px-4 py-2 text-right">{formatMoney(o.total)}</td>
                  </tr>
                  <tr className="text-emerald-700">
                    <td className="px-4 py-1" colSpan={6}>{t('Paid (verified)')}</td>
                    <td className="px-4 py-1 text-right">{formatMoney(o.amountPaid)}</td>
                  </tr>
                  <tr className="font-medium">
                    <td className="px-4 pt-1 pb-3" colSpan={6}>{t('Outstanding balance')}</td>
                    <td className="px-4 pt-1 pb-3 text-right">{formatMoney(o.outstanding)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>

          <Card>
            <CardHeader
              title={t('Payments')}
              subtitle={t(o.paymentMethod.name)}
              icon={Wallet}
              actions={can('payments.record') && Number(o.outstanding) > 0 && o.status !== 'CANCELLED' && <Button size="sm" variant="secondary" onClick={() => setPayOpen(true)}>{t('Record payment')}</Button>}
            />
            {o.payments.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-ink-50 text-[11px] text-ink-500 uppercase">
                    <tr>
                      <th className="px-4 py-2 text-left font-semibold">{t('Reference')}</th>
                      <th className="px-3 py-2 text-left font-semibold">{t('Method / provider ref.')}</th>
                      <th className="px-3 py-2 text-right font-semibold">{t('Amount')}</th>
                      <th className="px-3 py-2 text-left font-semibold">{t('Status')}</th>
                      <th className="px-3 py-2 text-left font-semibold">{t('Verification')}</th>
                      <th className="px-4 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {o.payments.map((p: any) => (
                      <tr key={p.id} className="border-t border-ink-100 align-top">
                        <td className="px-4 py-2.5">
                          <p className="font-medium">{p.reference}</p>
                          <p className="text-xs text-ink-500">{fmtDateTime(p.paidAt)} · {p.source === 'CUSTOMER' ? t('declared by the customer') : t('recorded by staff')}</p>
                        </td>
                        <td className="px-3 py-2.5 text-xs">
                          {t(p.method)}
                          <br />
                          <span className="text-ink-500">{p.providerReference ?? '—'}</span>
                        </td>
                        <td className="tabular px-3 py-2.5 text-right font-medium">{formatMoney(p.amount)}</td>
                        <td className="px-3 py-2.5"><PaymentRecordBadge status={p.status} /></td>
                        <td className="px-3 py-2.5 text-xs text-ink-600">{p.verifiedBy ? `${p.verifiedBy} · ${fmtDateTime(p.verifiedAt)}` : p.failureReason ?? '—'}</td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {p.status === 'PENDING_VERIFICATION' && can('payments.verify') && <VerifyPaymentButtons payment={p} />}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="px-4 py-5 text-sm text-ink-500">{t('No payments recorded.')}</p>
            )}
          </Card>

          <Card>
            <CardHeader title={t('Internal notes')} icon={MessageSquare} subtitle={t('Visible to staff only')} />
            {can('orders.notes') && (
              <form
                className="no-print flex gap-2 border-b border-ink-100 p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (note.trim()) addNote.mutate();
                }}
              >
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('Add a note for colleagues…')} />
                <Button type="submit" loading={addNote.isPending} disabled={!note.trim()}>{t('Add')}</Button>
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
              <p className="px-4 py-4 text-sm text-ink-500">{t('No notes.')}</p>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          {can('orders.accept') && DELIVERY_WAY_EDITABLE.includes(status) && (
            <Card>
              <CardHeader title={t('Delivery way')} icon={Truck} subtitle={t('You can still change it while the order is in the store.')} />
              <div className="p-4">
                <AcceptPanel order={o} mode="change" />
              </div>
            </Card>
          )}
          <Card>
            <CardHeader title={t('Trip')} icon={Store} />
            <div className="p-4 text-sm">
              {o.handover?.status === 'PLANNED' ? (
                <DL
                  cols={1}
                  items={[
                    ['Trip', <span className="font-medium">{o.handover.reference}{o.handover.specialCase && <Badge tone="amber" className="ml-2">{t('Below minimum')}</Badge>}</span>],
                    ['Delivery way', <DeliveryWayBadge way={o.handover.deliveryWay} />],
                    ['Load', `${tn(o.handover.orderCount, '{n} order', '{n} orders')} · ${formatWeight(o.handover.totalWeightKg)}`],
                    ['Driver', t('Not handed over yet')],
                  ]}
                />
              ) : o.handover ? (
                <DL
                  cols={1}
                  items={[
                    ['Trip', <span className="font-medium">{o.handover.reference}{o.handover.specialCase && <Badge tone="amber" className="ml-2">{t('Below minimum')}</Badge>}</span>],
                    ['Delivery way', <DeliveryWayBadge way={o.handover.deliveryWay} />],
                    ['Driver', <span>{o.handover.driverName} <a className="ml-1 inline-flex items-center gap-1 text-brand" href={`tel:${o.handover.driverPhone}`}><Phone className="size-3" />{o.handover.driverPhone}</a></span>],
                    ['Vehicle', o.handover.vehiclePlate ?? '—'],
                    ['Handed over', o.handover.handedOverBy ? t('{when} by {name}', { when: fmtDateTime(o.handover.createdAt), name: o.handover.handedOverBy }) : fmtDateTime(o.handover.createdAt)],
                    ...(o.handover.trips > 1 ? [['Trips', String(o.handover.trips)] as [string, string]] : []),
                    ...(o.handover.notes ? [['Note', o.handover.notes] as [string, string]] : []),
                  ]}
                />
              ) : (
                <p className="text-ink-500">{t('Not on a trip yet.')}</p>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title={t('History')} icon={FileClock} />
            <Timeline items={statusTimeline} />
          </Card>

          <Card>
            <CardHeader title={t('Audit trail')} icon={ShieldCheck} />
            <ul className="scroll-thin max-h-80 divide-y divide-ink-100 overflow-y-auto text-sm">
              {o.auditTrail.map((a: any) => (
                <li key={a.id} className="px-4 py-2.5">
                  <p>{a.summary}</p>
                  <p className="text-xs text-ink-500">{a.actor ?? t('System')} · {fmtDateTime(a.createdAt)}</p>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      {reporting && <ReportProblemModal order={o} open onClose={() => setReporting(false)} asStaff />}
      {payOpen && <RecordPaymentModal order={o} onClose={() => setPayOpen(false)} />}
    </div>
  );
}
