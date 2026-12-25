import { useState } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Boxes, FileSpreadsheet, PackagePlus, SlidersHorizontal } from 'lucide-react';
import { api, download } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { OrderStatusBadge } from '../../components/status';
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Pagination, ProgressBar, Select, Stat, Tabs, Textarea, useToast } from '../../components/ui';
import { localizeNote } from '../../lib/notes';
import { t } from '../../lib/i18n';

function StockModal({ kind, stock, onClose }: { kind: 'receive' | 'adjust'; stock: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ productId: String(stock[0]?.productId ?? ''), quantity: '', direction: 'OUT', supplierReference: '', reason: '' });
  const m = useMutation({
    mutationFn: () =>
      kind === 'receive'
        ? api.post('/admin/inventory/receive', { productId: Number(f.productId), quantity: Number(f.quantity), supplierReference: f.supplierReference || null, reason: f.reason || null })
        : api.post('/admin/inventory/adjust', { productId: Number(f.productId), quantityDelta: (f.direction === 'OUT' ? -1 : 1) * Number(f.quantity), reason: f.reason, type: f.direction === 'RETURN' ? 'RETURN' : 'ADJUSTMENT' }),
    onSuccess: () => {
      toast.success(kind === 'receive' ? t('Stock received') : t('Adjustment recorded'));
      qc.invalidateQueries({ predicate: (x) => ['inventory', 'movements', 'admin-products', 'catalogue'].includes(String(x.queryKey[0])) });
      onClose();
    },
    onError: toast.error,
  });
  const sel = stock.find((s) => String(s.productId) === f.productId);
  return (
    <Modal open onClose={onClose} title={kind === 'receive' ? t('Record incoming stock') : t('Stock adjustment')} footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button loading={m.isPending} disabled={!Number(f.quantity) || (kind === 'adjust' && f.reason.trim().length < 3)} onClick={() => m.mutate()}>{t('Save')}</Button></>}>
      <div className="space-y-3">
        <Field label={t('Product')}>
          <Select value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })}>
            {stock.map((s) => <option key={s.productId} value={s.productId}>{s.name}</option>)}
          </Select>
        </Field>
        {sel && <p className="text-xs text-ink-500">{t('Physical {physicalQty} · reserved {reservedQty} · available {availableQty}', { physicalQty: sel.physicalQty, reservedQty: sel.reservedQty, availableQty: sel.availableQty })}</p>}
        {kind === 'adjust' && (
          <Field label={t('Type')}>
            <Select value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}>
              <option value="OUT">{t('Decrease (damaged, lost, count correction)')}</option>
              <option value="IN">{t('Increase (count correction)')}</option>
              <option value="RETURN">{t('Customer return (increase)')}</option>
            </Select>
          </Field>
        )}
        <Field label={t('Quantity (cylinders)')} required><Input inputMode="numeric" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value.replace(/\D/g, '') })} /></Field>
        {kind === 'receive' && <Field label={t('Supplier / delivery note reference')}><Input value={f.supplierReference} onChange={(e) => setF({ ...f, supplierReference: e.target.value })} /></Field>}
        <Field label={kind === 'adjust' ? t('Reason') : t('Notes')} required={kind === 'adjust'}><Textarea rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        {kind === 'adjust' && <Alert tone="info">{t('Physical stock can never drop below what is reserved for approved orders.')}</Alert>}
      </div>
    </Modal>
  );
}

export default function Inventory() {
  const { can } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<'stock' | 'movements' | 'reservations'>('stock');
  const [modal, setModal] = useState<null | 'receive' | 'adjust'>(null);
  const [page, setPage] = useState(1);
  const stock = useQuery({ queryKey: ['inventory'], queryFn: () => api.get('/admin/inventory'), refetchInterval: 60_000 });
  const moves = useQuery({ queryKey: ['movements', page], queryFn: () => api.get(`/admin/inventory/movements?page=${page}&pageSize=25`), enabled: tab === 'movements', placeholderData: keepPreviousData });
  const res = useQuery({ queryKey: ['reservations'], queryFn: () => api.get('/admin/inventory/reservations'), enabled: tab === 'reservations' });
  const rows = stock.data?.stock ?? [];
  const low = rows.filter((r: any) => r.lowStock && r.status === 'ACTIVE');
  return (
    <div>
      <PageHeader
        title={t('Inventory')}
        subtitle={t('Physical stock in the depot, stock reserved for approved orders, and what is still available to sell.')}
        actions={
          <>
            {can('reports.export') && <Button variant="secondary" icon={FileSpreadsheet} onClick={() => download(`/admin/inventory/export?kind=${tab === 'movements' ? 'movements' : 'levels'}`, 'inventory.xlsx').catch(toast.error)}>{t('Export')}</Button>}
            {can('inventory.manage') && <><Button variant="secondary" icon={SlidersHorizontal} onClick={() => setModal('adjust')}>{t('Adjust')}</Button><Button icon={PackagePlus} onClick={() => setModal('receive')}>{t('Receive stock')}</Button></>}
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t('Physical cylinders')} value={rows.reduce((s: number, r: any) => s + r.physicalQty, 0).toLocaleString()} icon={Boxes} />
        <Stat label={t('Reserved for orders')} value={rows.reduce((s: number, r: any) => s + r.reservedQty, 0).toLocaleString()} icon={Boxes} tone="brand" />
        <Stat label={t('Available to sell')} value={rows.reduce((s: number, r: any) => s + r.availableQty, 0).toLocaleString()} icon={Boxes} tone="success" />
        <Stat label={t('Low-stock products')} value={low.length} icon={AlertTriangle} tone={low.length ? 'warning' : 'default'} />
      </div>
      {low.length > 0 && <Alert tone="warning" className="mb-4" title={t('Low stock')}>{low.map((l: any) => t('{name}: {n} available (alert at {min})', { name: l.name, n: l.availableQty, min: l.lowStockThreshold })).join(' · ')}</Alert>}
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'stock', label: t('Stock levels') }, { value: 'movements', label: t('Movement history') }, { value: 'reservations', label: t('Active reservations') }]} />
      <Card>
        {tab === 'stock' && (
          <DataTable
            rows={rows}
            loading={stock.isFetching}
            error={stock.error}
            rowKey={(r: any) => r.productId}
            columns={[
              { key: 'n', header: t('Product'), cell: (r: any) => <div><p className="font-medium">{r.name}</p><p className="text-xs text-ink-500">{r.sku}{r.status !== 'ACTIVE' && ` · ${r.status.toLowerCase()}`}</p></div> },
              { key: 'ph', header: t('Physical'), align: 'right', cell: (r: any) => r.physicalQty },
              { key: 're', header: t('Reserved'), align: 'right', cell: (r: any) => r.reservedQty },
              { key: 'av', header: t('Available'), align: 'right', cell: (r: any) => <span className={r.lowStock ? 'font-semibold text-amber-700' : 'font-semibold'}>{r.availableQty}</span> },
              { key: 'bar', header: t('Reserved share'), cell: (r: any) => <div className="w-28"><ProgressBar value={r.physicalQty ? (r.reservedQty / r.physicalQty) * 100 : 0} tone={r.lowStock ? 'amber' : 'brand'} /></div> },
              { key: 'pd', header: t('Awaiting approval'), align: 'right', cell: (r: any) => <span className="text-ink-600">{r.pendingDemandQty}</span> },
              { key: 'in', header: t('In (30 d)'), align: 'right', cell: (r: any) => <span className="text-emerald-700">+{r.received30d}</span> },
              { key: 'out', header: t('Out (30 d)'), align: 'right', cell: (r: any) => <span className="text-ink-600">−{r.issued30d}</span> },
              { key: 'st', header: '', cell: (r: any) => (r.lowStock ? <Badge tone="amber">{t('Low')}</Badge> : <Badge tone="green">OK</Badge>) },
            ]}
          />
        )}
        {tab === 'movements' && (
          <>
            <DataTable
              rows={moves.data?.rows}
              loading={moves.isFetching}
              error={moves.error}
              rowKey={(m: any) => m.id}
              dense
              columns={[
                { key: 'd', header: t('Date'), cell: (m: any) => <span className="text-xs">{fmtDateTime(m.createdAt)}</span> },
                { key: 'p', header: t('Product'), cell: (m: any) => m.product },
                { key: 't', header: t('Movement'), cell: (m: any) => <Badge tone={m.quantityDelta > 0 ? 'green' : m.movementType === 'DELIVERY' ? 'blue' : 'amber'}>{m.typeLabel}</Badge> },
                { key: 'q', header: t('Qty'), align: 'right', cell: (m: any) => <span className={m.quantityDelta > 0 ? 'text-emerald-700' : ''}>{m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}</span> },
                { key: 'b', header: t('Balance'), align: 'right', cell: (m: any) => m.balanceAfter },
                { key: 'r', header: t('Reference'), cell: (m: any) => <span className="text-xs">{m.orderNumber ?? m.supplierReference ?? '—'}</span> },
                { key: 'why', header: t('Reason'), cell: (m: any) => <span className="text-xs text-ink-600">{m.reason ? localizeNote(m.reason) : '—'}</span> },
                { key: 'by', header: t('By'), cell: (m: any) => <span className="text-xs">{m.actor ?? '—'}</span> },
              ]}
            />
            {moves.data && <Pagination page={page} pageSize={25} total={moves.data.total} onPage={setPage} />}
          </>
        )}
        {tab === 'reservations' && (
          <DataTable
            rows={res.data?.reservations}
            loading={res.isFetching}
            error={res.error}
            rowKey={(r: any) => r.id}
            empty={{ title: t('No active reservations') }}
            columns={[
              { key: 'o', header: t('Order'), cell: (r: any) => <Link to={`/admin/orders/${r.orderId}`} className="font-medium text-brand hover:underline">{r.orderNumber}</Link> },
              { key: 'p', header: t('Product'), cell: (r: any) => r.product },
              { key: 'q', header: t('Qty'), align: 'right', cell: (r: any) => r.quantity },
              { key: 's', header: t('Order status'), cell: (r: any) => <OrderStatusBadge status={r.orderStatus} /> },
              { key: 'd', header: t('Reserved'), cell: (r: any) => <span className="text-xs">{fmtDateTime(r.createdAt)}</span> },
            ]}
          />
        )}
      </Card>
      {modal && <StockModal kind={modal} stock={rows} onClose={() => setModal(null)} />}
    </div>
  );
}
