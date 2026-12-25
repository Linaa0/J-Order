import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Phone, Plus } from 'lucide-react';
import { formatMoney } from '@jgo/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime, fmtRelative } from '../../lib/format';
import { RecordPaymentModal, VerifyPaymentButtons } from '../../components/orderActions';
import { DeliveryWayBadge, PaymentRecordBadge } from '../../components/status';
import { Button, Card, cx, EmptyState, ErrorState, LoadingBlock, PageHeader, Segmented } from '../../components/ui';
import { t } from '../../lib/i18n';

type Filter = 'all' | 'declared' | 'none';

export default function FinanceDesk() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const focus = params.get('order') ? Number(params.get('order')) : null;
  const [filter, setFilter] = useState<Filter>('all');
  const [recording, setRecording] = useState<any>(null);
  const q = useQuery({ queryKey: ['finance-queue'], queryFn: () => api.get('/admin/payments/queue'), refetchInterval: 30_000 });
  useEffect(() => {
    if (focus && q.data) document.getElementById(`order-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focus, q.data]);

  const all: any[] = q.data?.orders ?? [];
  const declared = (o: any) => o.payments.some((p: any) => p.status === 'PENDING_VERIFICATION');
  const rows = all.filter((o) => (filter === 'declared' ? declared(o) : filter === 'none' ? !declared(o) : true));
  // Orders with a payment to check come first.
  rows.sort((a, b) => Number(declared(b)) - Number(declared(a)));

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={t('Finance')} subtitle={t('Confirm that accepted orders are paid. A confirmed order goes to the store to be handed to a driver.')} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('All ({n})', { n: all.length }) },
            { value: 'declared', label: t('Payment declared ({n})', { n: all.filter(declared).length }) },
            { value: 'none', label: t('Nothing received yet') },
          ]}
        />
        <Link to="/admin/payments" className="text-sm font-semibold text-brand hover:underline">{t('All payments')}</Link>
      </div>
      {q.isLoading ? (
        <LoadingBlock rows={6} />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !rows.length ? (
        <Card>
          <EmptyState icon={CheckCircle2} title={all.length ? t('Nothing in this filter') : t('Nothing waiting for payment')} description={t('Orders appear here after Sales accepts them, until the full amount is confirmed.')} />
        </Card>
      ) : (
        <div className="space-y-3">
          {rows.map((o) => {
            const pending = o.payments.filter((p: any) => p.status === 'PENDING_VERIFICATION');
            const others = o.payments.filter((p: any) => p.status !== 'PENDING_VERIFICATION');
            return (
              <Card key={o.id} id={`order-${o.id}`} className={cx('scroll-mt-24 p-4 sm:p-5', focus === o.id && 'ring-2 ring-brand/40')}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[15px] font-bold text-ink-900">{o.customerName}</p>
                    <p className="text-[13px] text-ink-500">
                      <Link to={`/admin/orders/${o.id}`} className="font-medium text-brand hover:underline">
                        {o.orderNumber}
                      </Link>{' '}· {t('accepted {when}', { when: fmtRelative(o.reviewedAt ?? o.createdAt) })} · {t(o.paymentMethod)}
                      {o.customerPhone && (
                        <>
                          {' '}
                          ·{' '}
                          <a href={`tel:${o.customerPhone}`} className="inline-flex items-center gap-1 hover:text-brand">
                            <Phone className="size-3" />
                            {o.customerPhone}
                          </a>
                        </>
                      )}
                    </p>
                    <div className="mt-1.5">
                      <DeliveryWayBadge way={o.deliveryWay} />
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-ink-500">{t('Still to pay')}</p>
                    <p className="tabular text-xl font-extrabold tracking-tight text-ink-900">{formatMoney(o.outstanding)}</p>
                    <p className="tabular text-xs text-ink-500">{t('of {total}', { total: formatMoney(o.total) })}
                      {Number(o.amountPaid) > 0 && ` · ${formatMoney(o.amountPaid)} confirmed`}
                    </p>
                  </div>
                </div>

                {pending.length > 0 && (
                  <ul className="mt-4 space-y-2">
                    {pending.map((p: any) => (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-orange-200 bg-orange-50/60 p-3">
                        <div className="min-w-0 text-sm">
                          <p className="font-semibold text-ink-900">
                            {t('{amount} by {method}', { amount: formatMoney(p.amount), method: p.method })}
                          </p>
                          <p className="text-[13px] text-ink-600">
                            {p.providerReference ? (
                              <>{t('Reference')}{' '}<b className="font-semibold text-ink-900">{p.providerReference}</b>
                              </>
                            ) : (
                              t('No reference given')
                            )}
                            {p.payerPhone && ` · ${t('from {phone}', { phone: p.payerPhone })}`} · {fmtDateTime(p.paidAt)} · {p.source === 'CUSTOMER' ? t('declared by the customer') : t('recorded by staff')}
                          </p>
                        </div>
                        {can('payments.verify') && <VerifyPaymentButtons payment={p} />}
                      </li>
                    ))}
                  </ul>
                )}
                {pending.length === 0 && <p className="mt-3 text-sm text-ink-500">{t('The customer hasn\'t declared a payment yet. Check your Mobile Money or bank statement, then record what arrived.')}</p>}

                {others.length > 0 && (
                  <ul className="mt-3 space-y-1 text-[13px] text-ink-600">
                    {others.map((p: any) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-2">
                        <PaymentRecordBadge status={p.status} /> {t('{amount} by {method}', { amount: formatMoney(p.amount), method: t(p.method) })}
                        {p.providerReference && ` · ${p.providerReference}`}
                      </li>
                    ))}
                  </ul>
                )}

                {can('payments.record') && (
                  <div className="mt-4 flex justify-end border-t border-ink-100 pt-3">
                    <Button size="sm" variant="secondary" icon={Plus} onClick={() => setRecording(o)}>{t('Record a payment received')}</Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
      {recording && <RecordPaymentModal order={recording} onClose={() => setRecording(null)} />}
    </div>
  );
}
