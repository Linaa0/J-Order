import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ClipboardList, FileSpreadsheet, FileText, FilterX, Plus } from 'lucide-react';
import { DELIVERY_AREA_LABELS, ORDER_STATUS_LABELS, PAYMENT_STATUS_LABELS } from '@jgo/shared';
import { useConfig } from '../../lib/branding';
import { api, download, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime, formatMoney } from '../../lib/format';
import { DataTable, type Column } from '../../components/DataTable';
import { DeliveryWayBadge, OrderStatusBadge, PaymentStatusBadge } from '../../components/status';
import { Button, Card, Input, PageHeader, Pagination, SearchInput, Select, Tabs, useToast } from '../../components/ui';
import { t, tn } from '../../lib/i18n';

const QUICK = [
  { value: '', label: t('All') },
  { value: 'NEW', label: t('Waiting for sales') },
  { value: 'AWAITING_PAYMENT', label: t('Waiting for payment') },
  { value: 'READY_AT_STORE', label: t('At the store') },
  { value: 'ON_THE_WAY', label: t('On the way') },
  { value: 'DELIVERED,RESOLVED', label: t('Received') },
  { value: 'PROBLEM_REPORTED', label: t('Problems') },
  { value: 'CANCELLED', label: t('Cancelled') },
];

export default function AdminOrders() {
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const { deliveryWays } = useConfig();
  const [exporting, setExporting] = useState<string | null>(null);
  const f = {
    q: sp.get('q') ?? '',
    status: sp.get('status') ?? '',
    paymentStatus: sp.get('paymentStatus') ?? '',
    deliveryWay: sp.get('deliveryWay') ?? '',
    deliveryArea: sp.get('deliveryArea') ?? '',
    productId: sp.get('productId') ?? '',
    from: sp.get('from') ?? '',
    to: sp.get('to') ?? '',
    sort: sp.get('sort') ?? 'createdAt',
    dir: (sp.get('dir') as 'asc' | 'desc') ?? 'desc',
    page: Number(sp.get('page') ?? 1),
  };
  const update = (patch: Partial<typeof f>) => {
    const next = { ...f, page: 1, ...patch };
    const p = new URLSearchParams();
    Object.entries(next).forEach(([k, v]) => {
      if (v !== '' && v !== undefined && !(k === 'page' && v === 1) && !(k === 'sort' && v === 'createdAt') && !(k === 'dir' && v === 'desc')) p.set(k, String(v));
    });
    setSp(p, { replace: true });
  };
  const query = qs({ ...f, pageSize: 25 });
  const q = useQuery({ queryKey: ['admin-orders', query], queryFn: () => api.get(`/admin/orders${query}`), placeholderData: keepPreviousData, refetchInterval: 30_000 });
  const products = useQuery({ queryKey: ['admin-products'], queryFn: () => api.get('/admin/products'), staleTime: 300_000 });
  const filtered = !!(f.q || f.status || f.paymentStatus || f.deliveryWay || f.deliveryArea || f.productId || f.from || f.to);

  const exportAs = async (format: 'xlsx' | 'pdf') => {
    setExporting(format);
    try {
      await download(`/admin/orders/export${qs({ ...f, format, page: undefined })}`, `orders.${format}`);
    } catch (e) {
      toast.error(e);
    } finally {
      setExporting(null);
    }
  };

  const columns: Column<any>[] = useMemo(
    () => [
      { key: 'n', header: '#', cell: (r) => <span className="tabular text-xs text-ink-400">{r.rowNumber}</span>, className: 'w-10' },
      { key: 'no', header: t('Order no.'), sortKey: 'orderNumber', sticky: true, cell: (r) => <Link to={`/admin/orders/${r.id}`} onClick={(e) => e.stopPropagation()} className="font-medium whitespace-nowrap text-brand hover:underline">{r.orderNumber}</Link> },
      { key: 'cust', header: t('Customer'), cell: (r) => <div className="min-w-[160px]"><p className="font-medium text-ink-900">{r.customerName}</p><p className="text-xs text-ink-500">{r.customerType === 'BUSINESS' ? t('Business') : t('Individual')}</p></div> },
      { key: 'tin', header: 'TIN', cell: (r) => <span className="tabular text-xs">{r.tin ?? '—'}</span> },
      { key: 'pc', header: t('Purchase code'), cell: (r) => <span className="text-xs">{r.purchaseCode ?? '—'}</span> },
      { key: 'prod', header: t('Products · qty'), cell: (r) => <ul className="min-w-[170px] text-xs leading-5">{r.items.map((i: any) => <li key={i.productId} className="whitespace-nowrap">{i.name} <span className="tabular font-medium">× {i.quantity}</span></li>)}</ul> },
      { key: 'tq', header: t('Total qty'), align: 'right', cell: (r) => r.totalQuantity },
      { key: 'w', header: t('Weight'), align: 'right', sortKey: 'weight', cell: (r) => <span className="whitespace-nowrap">{Number(r.totalWeightKg).toLocaleString('en-US', { maximumFractionDigits: 1 })} kg</span> },
      { key: 'tot', header: t('Amount'), align: 'right', sortKey: 'total', cell: (r) => <span className="font-medium whitespace-nowrap">{formatMoney(r.total)}</span> },
      { key: 'pm', header: t('Pay method'), cell: (r) => <span className="text-xs whitespace-nowrap">{t(r.paymentMethod)}</span> },
      { key: 'ps', header: t('Payment'), cell: (r) => <PaymentStatusBadge status={r.paymentStatus} /> },
      { key: 'st', header: t('Stage'), cell: (r) => <OrderStatusBadge status={r.status} /> },
      { key: 'ar', header: t('Area'), cell: (r) => <span className="text-xs whitespace-nowrap">{t(DELIVERY_AREA_LABELS[r.deliveryArea as 'KIGALI'])}{r.deliveryDistrict ? ` · ${r.deliveryDistrict}` : ''}</span> },
      { key: 'way', header: t('Delivery way'), cell: (r) => <DeliveryWayBadge way={r.deliveryWay} /> },
      { key: 'd', header: t('Trip / driver'), cell: (r) => (r.handover ? <span className="text-xs whitespace-nowrap"><span className="font-medium">{r.handover.reference}</span><span className="block text-ink-500">{r.handover.status === 'PLANNED' ? t('Planned, not left yet') : `${r.handover.driverName} · ${r.handover.driverPhone}`}</span></span> : <span className="text-ink-300">—</span>) },
      { key: 'dt', header: t('Order date'), sortKey: 'createdAt', cell: (r) => <span className="text-xs whitespace-nowrap text-ink-600">{fmtDateTime(r.createdAt)}</span> },
      { key: 'act', header: '', cell: (r) => <Link to={`/admin/orders/${r.id}`} onClick={(e) => e.stopPropagation()} className="text-xs font-medium text-brand hover:underline">{t('Open')}</Link> },
    ],
    [],
  );

  return (
    <div>
      <PageHeader
        title={t('Orders')}
        subtitle={t('Every order, at whatever step it is: sales, payment, store, on the way, received.')}
        actions={
          (can('orders.export') || can('orders.create')) && (
            <>
              {can('orders.create') && (
                <Link to="/admin/orders/new">
                  <Button icon={Plus}>{t('New order')}</Button>
                </Link>
              )}
              {can('orders.export') && (<>
              <Button variant="secondary" icon={FileSpreadsheet} loading={exporting === 'xlsx'} onClick={() => exportAs('xlsx')}>{t('Excel')}</Button>
              <Button variant="secondary" icon={FileText} loading={exporting === 'pdf'} onClick={() => exportAs('pdf')}>{t('PDF')}</Button></>)}
            </>
          )
        }
      />
      <Tabs className="mb-4" value={f.status} onChange={(v) => update({ status: v })} tabs={QUICK.map((item) => ({ value: item.value, label: item.label }))} />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 p-3">
          <SearchInput className="w-full sm:w-72" value={f.q} onChange={(v) => update({ q: v })} placeholder={t('Order no., customer, phone, TIN')} />
          <Select aria-label={t('Payment status')} className="w-44" value={f.paymentStatus} onChange={(e) => update({ paymentStatus: e.target.value })}>
            <option value="">{t('Any payment status')}</option>
            {Object.entries(PAYMENT_STATUS_LABELS).map(([k, l]) => (
              <option key={k} value={k}>{t(l)}</option>
            ))}
          </Select>
          <Select aria-label={t('Order status')} className="w-44" value={QUICK.some((x) => x.value === f.status) ? '' : f.status} onChange={(e) => update({ status: e.target.value })}>
            <option value="">{t('Any stage')}</option>
            {Object.entries(ORDER_STATUS_LABELS).map(([k, l]) => (
              <option key={k} value={k}>{t(l)}</option>
            ))}
          </Select>
          <Select aria-label={t('Area')} className="w-40" value={f.deliveryArea} onChange={(e) => update({ deliveryArea: e.target.value })}>
            <option value="">{t('Kigali & outside')}</option>
            {Object.entries(DELIVERY_AREA_LABELS).map(([k, l]) => (
              <option key={k} value={k}>{t(l)}</option>
            ))}
          </Select>
          <Select aria-label={t('Delivery way')} className="w-40" value={f.deliveryWay} onChange={(e) => update({ deliveryWay: e.target.value })}>
            <option value="">{t('Any delivery way')}</option>
            {deliveryWays.map((w) => (
              <option key={w.code} value={w.code}>{w.label}</option>
            ))}
          </Select>
          <Select aria-label={t('Product')} className="w-44" value={f.productId} onChange={(e) => update({ productId: e.target.value })}>
            <option value="">{t('Any product')}</option>
            {products.data?.products.map((p: any) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
          <div className="flex items-center gap-1.5">
            <Input type="date" aria-label={t('From date')} className="w-[150px]" value={f.from} onChange={(e) => update({ from: e.target.value })} />
            <span className="text-ink-400">–</span>
            <Input type="date" aria-label={t('To date')} className="w-[150px]" value={f.to} onChange={(e) => update({ to: e.target.value })} />
          </div>
          {filtered && (
            <Button variant="ghost" size="sm" icon={FilterX} onClick={() => setSp(new URLSearchParams(), { replace: true })}>{t('Clear')}</Button>
          )}
          <span className="ml-auto text-xs text-ink-500">{q.data ? tn(q.data.total, '{n} order', '{n} orders') : ''}</span>
        </div>
        <DataTable
          columns={columns}
          rows={q.data?.rows}
          loading={q.isFetching}
          error={q.error}
          onRetry={() => q.refetch()}
          rowKey={(r) => r.id}
          onRowClick={(r) => nav(`/admin/orders/${r.id}`)}
          sort={{ key: f.sort, dir: f.dir }}
          onSort={(k) => update({ sort: k, dir: f.sort === k && f.dir === 'desc' ? 'asc' : 'desc', page: f.page })}
          dense
          empty={{ icon: filtered ? FilterX : ClipboardList, title: filtered ? t('No orders match these filters') : t('No orders yet'), description: filtered ? t('Try clearing a filter.') : t('Orders placed by customers appear here in real time.') }}
        />
        {q.data && <Pagination page={f.page} pageSize={25} total={q.data.total} onPage={(p) => update({ page: p })} />}
      </Card>
    </div>
  );
}
