import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, Wallet } from 'lucide-react';
import { PAYMENT_RECORD_STATUS_LABELS } from '@jgo/shared';
import { api, download, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime, formatMoney } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { OrderStatusBadge, PaymentRecordBadge, PaymentStatusBadge } from '../../components/status';
import { Button, Card, ConfirmDialog, Input, PageHeader, Pagination, SearchInput, Select, Tabs, useToast } from '../../components/ui';
import { t } from '../../lib/i18n';

export default function Payments() {
  const [sp, setSp] = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const tab = (sp.get('tab') as 'payments' | 'outstanding') ?? 'payments';
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [act, setAct] = useState<{ kind: 'reject' | 'refund'; p: any } | null>(null);
  const query = qs({ status, q, from, to, page, pageSize: 25 });
  const list = useQuery({ queryKey: ['payments', query], queryFn: () => api.get(`/admin/payments${query}`), enabled: tab === 'payments', placeholderData: keepPreviousData });
  const out = useQuery({ queryKey: ['outstanding', page], queryFn: () => api.get(`/admin/payments/outstanding?page=${page}&pageSize=25`), enabled: tab === 'outstanding', placeholderData: keepPreviousData });
  const refresh = () => qc.invalidateQueries({ predicate: (x) => ['payments', 'outstanding'].includes(String(x.queryKey[0])) });
  const verify = useMutation({ mutationFn: (id: number) => api.post(`/admin/payments/${id}/verify`, {}), onSuccess: () => { toast.success(t('Payment verified')); refresh(); }, onError: toast.error });
  const action = useMutation({
    mutationFn: ({ kind, id, reason }: { kind: string; id: number; reason: string }) => api.post(`/admin/payments/${id}/${kind}`, { reason }),
    onSuccess: () => { toast.success(t('Saved')); setAct(null); refresh(); },
    onError: toast.error,
  });
  return (
    <div>
      <PageHeader
        title={t('Payments')}
        subtitle={t('Verify customer payments, record receipts and follow up outstanding balances. No payment provider is connected — every payment is verified by finance.')}
        actions={can('reports.export') && <Button variant="secondary" icon={FileSpreadsheet} onClick={() => download(`/admin/payments/export${qs({ status, q, from, to })}`, 'payments.xlsx').catch(toast.error)}>{t('Export')}</Button>}
      />
      <Tabs className="mb-4" value={tab} onChange={(v) => { setSp({ tab: v }); setPage(1); }} tabs={[{ value: 'payments', label: t('Payment records') }, { value: 'outstanding', label: t('Outstanding balances') }]} />
      {tab === 'payments' ? (
        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 p-3">
            <SearchInput className="w-full sm:w-72" value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t('Reference, provider ref, order, customer')} />
            <Select className="w-52" aria-label={t('Status')} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">{t('All statuses')}</option>
              {Object.entries(PAYMENT_RECORD_STATUS_LABELS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}
            </Select>
            <Input type="date" aria-label={t('From')} className="w-[150px]" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" aria-label={t('To')} className="w-[150px]" value={to} onChange={(e) => setTo(e.target.value)} />
            {list.data && <span className="ml-auto text-xs text-ink-500">{t('{total} payments · {sum}', { total: list.data.total, sum: formatMoney(list.data.sum) })}</span>}
          </div>
          <DataTable
            rows={list.data?.rows}
            loading={list.isFetching}
            error={list.error}
            rowKey={(p: any) => p.id}
            empty={{ icon: Wallet, title: t('No payments match') }}
            columns={[
              { key: 'r', header: t('Reference'), cell: (p: any) => <div><p className="font-medium">{p.reference}</p><p className="text-xs text-ink-500">{fmtDateTime(p.paidAt)} · {p.source.toLowerCase()}</p></div> },
              { key: 'o', header: t('Order / customer'), cell: (p: any) => <div><Link to={`/admin/orders/${p.orderId}`} className="text-sm font-medium text-brand hover:underline">{p.orderNumber}</Link><p className="text-xs text-ink-500">{p.customerName}</p></div> },
              { key: 'm', header: t('Method / provider ref.'), cell: (p: any) => <div className="text-xs"><p>{t(p.method)}</p><p className="text-ink-500">{p.providerReference ?? '—'}</p></div> },
              { key: 'a', header: t('Amount'), align: 'right', cell: (p: any) => <span className="font-medium">{formatMoney(p.amount)}</span> },
              { key: 'ob', header: t('Order balance'), align: 'right', cell: (p: any) => <span className="text-xs">{formatMoney(p.orderOutstanding)}</span> },
              { key: 's', header: t('Status'), cell: (p: any) => <PaymentRecordBadge status={p.status} /> },
              { key: 'v', header: t('Verified by'), cell: (p: any) => <span className="text-xs">{p.verifiedBy ?? (p.failureReason ? <span className="text-red-700">{p.failureReason}</span> : '—')}</span> },
              {
                key: 'act',
                header: '',
                cell: (p: any) => (
                  <span className="flex justify-end gap-1">
                    {p.status === 'PENDING_VERIFICATION' && can('payments.verify') && (
                      <>
                        <Button size="xs" loading={verify.isPending && verify.variables === p.id} onClick={() => verify.mutate(p.id)}>{t('Verify')}</Button>
                        <Button size="xs" variant="ghost" className="text-red-600" onClick={() => setAct({ kind: 'reject', p })}>{t('Reject')}</Button>
                      </>
                    )}
                    {p.status === 'VERIFIED' && can('payments.refund') && <Button size="xs" variant="ghost" onClick={() => setAct({ kind: 'refund', p })}>{t('Refund')}</Button>}
                  </span>
                ),
              },
            ]}
          />
          {list.data && <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />}
        </Card>
      ) : (
        <Card>
          {out.data && <div className="border-b border-ink-100 px-4 py-3 text-sm">{t('{n} orders with a balance · {amount} still to pay', { n: out.data.total, amount: formatMoney(out.data.sum) })}</div>}
          <DataTable
            rows={out.data?.rows}
            loading={out.isFetching}
            error={out.error}
            rowKey={(o: any) => o.id}
            empty={{ icon: Wallet, title: t('No outstanding balances') }}
            columns={[
              { key: 'o', header: t('Order'), cell: (o: any) => <Link to={`/admin/orders/${o.id}`} className="font-medium text-brand hover:underline">{o.orderNumber}</Link> },
              { key: 'c', header: t('Customer'), cell: (o: any) => <div><p className="text-sm">{o.customerName}</p><p className="text-xs text-ink-500">{o.customerPhone}</p></div> },
              { key: 'm', header: t('Method'), cell: (o: any) => <span className="text-xs">{t(o.method)}</span> },
              { key: 't', header: t('Total'), align: 'right', cell: (o: any) => formatMoney(o.total) },
              { key: 'p', header: t('Paid'), align: 'right', cell: (o: any) => formatMoney(o.amountPaid) },
              { key: 'b', header: t('Outstanding'), align: 'right', cell: (o: any) => <span className="font-semibold text-amber-700">{formatMoney(o.outstanding)}</span> },
              { key: 'ps', header: t('Payment'), cell: (o: any) => <PaymentStatusBadge status={o.paymentStatus} /> },
              { key: 'os', header: t('Order'), cell: (o: any) => <OrderStatusBadge status={o.status} /> },
              { key: 'age', header: t('Age'), align: 'right', cell: (o: any) => <span className="text-xs">{o.ageDays} d</span> },
            ]}
          />
          {out.data && <Pagination page={page} pageSize={25} total={out.data.total} onPage={setPage} />}
        </Card>
      )}
      <ConfirmDialog
        open={!!act}
        onClose={() => setAct(null)}
        title={act?.kind === 'refund' ? t('Record refund') : t('Reject payment')}
        description={act ? `${act.p.reference} · ${formatMoney(act.p.amount)} · ${act.p.orderNumber}` : ''}
        reasonLabel={t('Reason')}
        reasonRequired
        tone="danger"
        confirmLabel={act?.kind === 'refund' ? t('Record refund') : t('Reject')}
        loading={action.isPending}
        onConfirm={(reason) => act && action.mutate({ kind: act.kind, id: act.p.id, reason })}
      />
    </div>
  );
}
