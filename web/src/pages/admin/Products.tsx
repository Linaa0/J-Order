import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cylinder, ImageUp, Pencil, Plus, Tags } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtDateTime, formatMoney, formatWeight } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { Alert, Badge, Button, Card, Checkbox, EmptyState, ErrorState, Field, IconButton, Input, LoadingBlock, Modal, PageHeader, Select, Textarea, useToast } from '../../components/ui';
import { t } from '../../lib/i18n';

function ProductForm({ product, categories, onClose }: { product: any | null; categories: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    sku: product?.sku ?? '',
    name: product?.name ?? '',
    categoryId: String(product?.categoryId ?? categories[0]?.id ?? ''),
    cylinderSizeKg: product ? String(Number(product.cylinderSizeKg)) : '',
    deliveryWeightKg: product ? String(Number(product.deliveryWeightKg)) : '',
    unitPrice: product ? String(Number(product.unitPrice)) : '',
    description: product?.description ?? '',
    status: product?.status ?? 'ACTIVE',
    lowStockThreshold: product ? String(product.lowStockThreshold) : '',
    sortOrder: String(product?.sortOrder ?? 0),
  });
  const history = useQuery({ queryKey: ['price-history', product?.id], queryFn: () => api.get(`/admin/products/${product.id}/price-history`), enabled: !!product });
  const m = useMutation({
    mutationFn: () => {
      const body = { ...f, categoryId: Number(f.categoryId), lowStockThreshold: f.lowStockThreshold ? Number(f.lowStockThreshold) : undefined, sortOrder: Number(f.sortOrder || 0), description: f.description || null };
      return product ? api.put(`/admin/products/${product.id}`, body) : api.post('/admin/products', body);
    },
    onSuccess: () => {
      toast.success(t('Product saved'));
      qc.invalidateQueries({ queryKey: ['admin-products'] });
      qc.invalidateQueries({ queryKey: ['catalogue'] });
      onClose();
    },
    onError: toast.error,
  });
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.replace(/[^\d.]/g, '') });
  return (
    <Modal open onClose={onClose} title={product ? t('Edit {name}', { name: product.name }) : t('New product')} size="lg" footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('Save product')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Product name')} required className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={t('e.g. 12 kg LPG refill')} /></Field>
        <Field label="SKU" required><Input value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} /></Field>
        <Field label={t('Category')} required>
          <Select value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label={t('Cylinder size (kg of gas)')} required><Input inputMode="decimal" value={f.cylinderSizeKg} onChange={num('cylinderSizeKg')} /></Field>
        <Field label={t('Actual delivery weight per unit (kg)')} required hint={t('Full cylinder including the cylinder itself. Used to check delivery loads.')}><Input inputMode="decimal" value={f.deliveryWeightKg} onChange={num('deliveryWeightKg')} /></Field>
        <Field label={t('Unit price (RWF)')} required><Input inputMode="decimal" value={f.unitPrice} onChange={num('unitPrice')} /></Field>
        <Field label={t('Low-stock alert at')} hint={t('Leave blank for the default')}><Input inputMode="numeric" value={f.lowStockThreshold} onChange={num('lowStockThreshold')} /></Field>
        <Field label={t('Status')}>
          <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="ACTIVE">{t('Active — orderable')}</option>
            <option value="INACTIVE">{t('Inactive — hidden')}</option>
            <option value="DISCONTINUED">{t('Discontinued')}</option>
          </Select>
        </Field>
        <Field label={t('Display order')}><Input inputMode="numeric" value={f.sortOrder} onChange={num('sortOrder')} /></Field>
        <Field label={t('Description')} className="sm:col-span-2"><Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      </div>
      {product && <Alert tone="info" className="mt-4">{t('Price and weight changes apply to new orders only. Existing orders keep the values they were placed with.')}</Alert>}
      {history.data?.history.length > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-xs font-semibold text-ink-500 uppercase">{t('Price history')}</p>
          <ul className="space-y-1 text-xs text-ink-600">
            {history.data.history.map((h: any) => <li key={h.id}>{fmtDateTime(h.createdAt)} · {h.oldPrice ? `${formatMoney(h.oldPrice)} → ` : ''}{formatMoney(h.newPrice)} · {h.changedBy ?? t('System')}</li>)}
          </ul>
        </div>
      )}
    </Modal>
  );
}

function CategoryModal({ categories, onClose }: { categories: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const save = useMutation({
    mutationFn: (c: any) => (c.id ? api.put(`/admin/products/categories/${c.id}`, c) : api.post('/admin/products/categories', c)),
    onSuccess: () => { toast.success(t('Category saved')); setName(''); setDescription(''); qc.invalidateQueries({ queryKey: ['categories'] }); },
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title={t('Product categories')} footer={<Button variant="secondary" onClick={onClose}>{t('Done')}</Button>}>
      <ul className="mb-4 divide-y divide-ink-100 rounded-lg border border-ink-200">
        {categories.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
            <span>{c.name}{c.description && <span className="block text-xs text-ink-500">{c.description}</span>}</span>
            <Checkbox label={t('Active')} checked={c.active} onChange={(v) => save.mutate({ id: c.id, name: c.name, description: c.description, sortOrder: c.sortOrder, active: v })} />
          </li>
        ))}
      </ul>
      <div className="grid gap-2">
        <Field label={t('New category')}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('e.g. LPG refill')} /></Field>
        <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('Description (optional)')} />
        <Button disabled={name.trim().length < 2} loading={save.isPending} onClick={() => save.mutate({ name, description: description || null, sortOrder: categories.length + 1, active: true })}>{t('Add category')}</Button>
      </div>
    </Modal>
  );
}

export default function Products() {
  const qc = useQueryClient();
  const toast = useToast();
  const [edit, setEdit] = useState<any | null | 'new'>(null);
  const [cats, setCats] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadFor, setUploadFor] = useState<number | null>(null);
  const q = useQuery({ queryKey: ['admin-products'], queryFn: () => api.get('/admin/products') });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.get('/admin/products/categories') });
  const upload = async (file: File) => {
    if (!uploadFor) return;
    const fd = new FormData();
    fd.append('image', file);
    try {
      await api.post(`/admin/products/${uploadFor}/image`, fd);
      toast.success(t('Image uploaded'));
      qc.invalidateQueries({ queryKey: ['admin-products'] });
    } catch (e) {
      toast.error(e);
    }
  };
  const cl = categories.data?.categories ?? [];
  return (
    <div>
      <PageHeader
        title={t('Products')}
        subtitle={t('Cylinder sizes, prices and actual delivery weights. Weights decide which delivery way fits an order.')}
        actions={<><Button variant="secondary" icon={Tags} onClick={() => setCats(true)}>{t('Categories')}</Button><Button icon={Plus} disabled={!cl.length} onClick={() => setEdit('new')}>{t('New product')}</Button></>}
      />
      {!cl.length && !categories.isLoading && <Alert tone="info" className="mb-4">{t('Create a product category first.')}</Alert>}
      <Card>
        {q.isLoading ? <LoadingBlock /> : q.error ? <ErrorState error={q.error} /> : !q.data.products.length ? (
          <EmptyState icon={Cylinder} title={t('No products yet')} description={t('Add the LPG products customers can order.')} />
        ) : (
          <DataTable
            rows={q.data.products}
            rowKey={(p: any) => p.id}
            columns={[
              { key: 'img', header: '', cell: (p: any) => (p.imagePath ? <img src={p.imagePath} alt="" className="size-10 rounded-md border border-ink-200 object-contain" /> : <span className="grid size-10 place-items-center rounded-md bg-ink-100"><Cylinder className="size-5 text-ink-400" /></span>) },
              { key: 'n', header: t('Product'), cell: (p: any) => <div><p className="font-medium">{p.name}</p><p className="text-xs text-ink-500">{p.sku} · {p.category}</p></div> },
              { key: 's', header: t('Size'), align: 'right', cell: (p: any) => formatWeight(p.cylinderSizeKg) },
              { key: 'w', header: t('Delivery weight'), align: 'right', cell: (p: any) => formatWeight(p.deliveryWeightKg) },
              { key: 'p', header: t('Price'), align: 'right', cell: (p: any) => <span className="font-medium">{formatMoney(p.unitPrice)}</span> },
              { key: 'st', header: t('Stock (available)'), align: 'right', cell: (p: any) => <span className={p.lowStock ? 'font-medium text-amber-700' : ''}>{p.availableQty} <span className="text-xs text-ink-400">/ {p.physicalQty}</span></span> },
              { key: 'status', header: t('Status'), cell: (p: any) => <Badge tone={p.status === 'ACTIVE' ? 'green' : 'gray'}>{p.status.toLowerCase()}</Badge> },
              { key: 'a', header: '', cell: (p: any) => <span className="flex justify-end gap-1"><IconButton icon={ImageUp} label={t('Upload image')} onClick={() => { setUploadFor(p.id); fileRef.current?.click(); }} /><IconButton icon={Pencil} label={t('Edit')} onClick={() => setEdit(p)} /></span> },
            ]}
          />
        )}
      </Card>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} />
      {edit && <ProductForm product={edit === 'new' ? null : edit} categories={cl} onClose={() => setEdit(null)} />}
      {cats && <CategoryModal categories={cl} onClose={() => setCats(false)} />}
    </div>
  );
}
