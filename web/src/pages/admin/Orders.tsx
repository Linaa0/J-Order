import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ClipboardList, FileSpreadsheet, FileText, FilterX, Layers, Plus } from 'lucide-react';
import { DELIVERY_STATUS_LABELS, ORDER_STATUS_LABELS, PAYMENT_STATUS_LABELS } from '@jgo/shared';
import { api, download, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime, formatMoney } from '../../lib/format';
import { DataTable, type Column } from '../../components/DataTable';
import { ClassificationBadge, OrderStatusBadge, PaymentStatusBadge } from '../../components/status';
import { Button, Card, Input, PageHeader, Pagination, SearchInput, Select, Tabs, useToast } from '../../components/ui';

const QUICK = [
  { value: '', label: 'All' },
  { value: 'PENDING,UNDER_REVIEW', label: 'Needs review' },
  { value: 'APPROVED,PROCESSING', label: 'In preparation' },
  { value: 'READY_FOR_DISPATCH', label: 'Ready for dispatch' },
  { value: 'ASSIGNED,OUT_FOR_DELIVERY', label: 'In delivery' },
  { value: 'DELIVERED', label: 'Delivered' },
  { value: 'FAILED_DELIVERY', label: 'Failed' },
  { value: 'CANCELLED,REJECTED', label: 'Closed' },
];

export default function AdminOrders() {
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const [exporting, setExporting] = useState<string | null>(null);
  const f = {
    q: sp.get('q') ?? '',
    status: sp.get('status') ?? '',
    paymentStatus: sp.get('paymentStatus') ?? '',
    classification: sp.get('classification') ?? '',
    deliveryStatus: sp.get('deliveryStatus') ?? '',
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
  const filtered = !!(f.q || f.status || f.paymentStatus || f.classification || f.deliveryStatus || f.productId || f.from || f.to);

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
      { key: 'no', header: 'Order no.', sortKey: 'orderNumber', sticky: true, cell: (r) => <Link to={`/admin/orders/${r.id}`} onClick={(e) => e.stopPropagation()} className="font-medium whitespace-nowrap text-brand hover:underline">{r.orderNumber}</Link> },
      { key: 'cust', header: 'Customer', cell: (r) => <div className="min-w-[160px]"><p className="font-medium text-ink-900">{r.customerName}</p><p className="text-xs text-ink-500">{r.customerType === 'BUSINESS' ? 'Business' : 'Individual'}</p></div> },
      { key: 'tin', header: 'TIN', cell: (r) => <span className="tabular text-xs">{r.tin ?? '—'}</span> },
      { key: 'pc', header: 'Purchase code', cell: (r) => <span className="text-xs">{r.purchaseCode ?? '—'}</span> },
      { key: 'prod', header: 'Products · qty', cell: (r) => <ul className="min-w-[170px] text-xs leading-5">{r.items.map((i: any) => <li key={i.productId} className="whitespace-nowrap">{i.name} <span className="tabular font-medium">× {i.quantity}</span></li>)}</ul> },
      { key: 'tq', header: 'Total qty', align: 'right', cell: (r) => r.totalQuantity },
      { key: 'w', header: 'Weight', align: 'right', sortKey: 'weight', cell: (r) => <span className="whitespace-nowrap">{Number(r.totalWeightKg).toLocaleString('en-US', { maximumFractionDigits: 1 })} kg</span> },
      { key: 'tot', header: 'Amount', align: 'right', sortKey: 'total', cell: (r) => <span className="font-medium whitespace-nowrap">{formatMoney(r.total)}</span> },
      { key: 'pm', header: 'Pay method', cell: (r) => <span className="text-xs whitespace-nowrap">{r.paymentMethod}</span> },
      { key: 'ps', header: 'Payment', cell: (r) => <PaymentStatusBadge status={r.paymentStatus} /> },
      { key: 'ap', header: 'Approval', cell: (r) => <span className="text-xs whitespace-nowrap">{['PENDING', 'UNDER_REVIEW'].includes(r.status) ? 'Awaiting' : r.status === 'REJECTED' ? 'Rejected' : r.status === 'CANCELLED' && !r.reviewedAt ? '—' : 'Approved'}</span> },
      { key: 'st', header: 'Status', cell: (r) => <OrderStatusBadge status={r.status} /> },
      { key: 'cl', header: 'Class', cell: (r) => <ClassificationBadge value={r.classification} /> },
      { key: 'g', header: 'Group', cell: (r) => (r.group ? <span className="text-xs font-medium whitespace-nowrap">{r.group.reference}</span> : <span className="text-ink-300">—</span>) },
      { key: 't', header: 'Truck', cell: (r) => <span className="text-xs whitespace-nowrap">{r.delivery?.truck?.registrationNumber ?? '—'}</span> },
      { key: 'd', header: 'Driver', cell: (r) => <span className="text-xs whitespace-nowrap">{r.delivery?.driver?.name ?? '—'}</span> },
      { key: 'dt', header: 'Order date', sortKey: 'createdAt', cell: (r) => <span className="text-xs whitespace-nowrap text-ink-600">{fmtDateTime(r.createdAt)}</span> },
      { key: 'act', header: '', cell: (r) => <Link to={`/admin/orders/${r.id}`} onClick={(e) => e.stopPropagation()} className="text-xs font-medium text-brand hover:underline">Open</Link> },
    ],
    [],
  );

  return (
    <div>
      <PageHeader
        title="Orders"
        subtitle="Every customer order with payment, approval, grouping and delivery status."
        actions={
          (can('orders.export') || can('orders.create')) && (
            <>
              {can('orders.create') && (
                <Link to="/admin/orders/new">
                  <Button icon={Plus}>New order</Button>
                </Link>
              )}
              {can('orders.export') && (<>
              <Button variant="secondary" icon={FileSpreadsheet} loading={exporting === 'xlsx'} onClick={() => exportAs('xlsx')}>
                Excel
              </Button>
              <Button variant="secondary" icon={FileText} loading={exporting === 'pdf'} onClick={() => exportAs('pdf')}>
                PDF
              </Button></>)}
            </>
          )
        }
      />
      <Tabs className="mb-4" value={f.status} onChange={(v) => update({ status: v })} tabs={QUICK.map((t) => ({ value: t.value, label: t.label }))} />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 p-3">
          <SearchInput className="w-full sm:w-72" value={f.q} onChange={(v) => update({ q: v })} placeholder="Order no., customer, TIN, purchase code" />
          <Select aria-label="Payment status" className="w-44" value={f.paymentStatus} onChange={(e) => update({ paymentStatus: e.target.value })}>
            <option value="">Any payment status</option>
            {Object.entries(PAYMENT_STATUS_LABELS).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </Select>
          <Select aria-label="Order status" className="w-44" value={QUICK.some((x) => x.value === f.status) ? '' : f.status} onChange={(e) => update({ status: e.target.value })}>
            <option value="">Any order status</option>
            {Object.entries(ORDER_STATUS_LABELS).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </Select>
          <Select aria-label="Classification" className="w-36" value={f.classification} onChange={(e) => update({ classification: e.target.value })}>
            <option value="">Single & grouped</option>
            <option value="SINGLE">Single</option>
            <option value="GROUPED">Grouped</option>
          </Select>
          <Select aria-label="Delivery status" className="w-44" value={f.deliveryStatus} onChange={(e) => update({ deliveryStatus: e.target.value })}>
            <option value="">Any delivery status</option>
            {Object.entries(DELIVERY_STATUS_LABELS).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </Select>
          <Select aria-label="Product" className="w-44" value={f.productId} onChange={(e) => update({ productId: e.target.value })}>
            <option value="">Any product</option>
            {products.data?.products.map((p: any) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
          <div className="flex items-center gap-1.5">
            <Input type="date" aria-label="From date" className="w-[150px]" value={f.from} onChange={(e) => update({ from: e.target.value })} />
            <span className="text-ink-400">–</span>
            <Input type="date" aria-label="To date" className="w-[150px]" value={f.to} onChange={(e) => update({ to: e.target.value })} />
          </div>
          {filtered && (
            <Button variant="ghost" size="sm" icon={FilterX} onClick={() => setSp(new URLSearchParams(), { replace: true })}>
              Clear
            </Button>
          )}
          <span className="ml-auto text-xs text-ink-500">{q.data ? `${q.data.total.toLocaleString()} orders` : ''}</span>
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
          empty={{ icon: filtered ? FilterX : ClipboardList, title: filtered ? 'No orders match these filters' : 'No orders yet', description: filtered ? 'Try clearing a filter.' : 'Orders placed by customers appear here in real time.' }}
        />
        {q.data && <Pagination page={f.page} pageSize={25} total={q.data.total} onPage={(p) => update({ page: p })} />}
      </Card>
      <p className="mt-3 flex items-center gap-1.5 text-xs text-ink-500">
        <Layers className="size-3.5" /> Grouping is planned from the <Link to="/admin/dispatch" className="text-brand hover:underline">dispatch board</Link>. Each customer order keeps its own number even when delivered together.
      </p>
    </div>
  );
}
