import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cylinder, ImageUp, Pencil, Plus, Tags } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtDateTime, formatMoney, formatWeight } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { Alert, Badge, Button, Card, Checkbox, EmptyState, ErrorState, Field, IconButton, Input, LoadingBlock, Modal, PageHeader, Select, Textarea, useToast } from '../../components/ui';
import { t } from '../../i18n';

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
      toast.success(t('prod.productSaved'));
      qc.invalidateQueries({ queryKey: ['admin-products'] });
      qc.invalidateQueries({ queryKey: ['catalogue'] });
      onClose();
    },
    onError: toast.error,
  });
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.replace(/[^\d.]/g, '') });
  return (
    <Modal open onClose={onClose} title={product ? t('common.editName', { name: product.name }) : t('prod.newProduct')} size="lg" footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('prod.saveProduct')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('prod.productName')} required className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={t('prod.eG12Kg')} /></Field>
        <Field label={t('prod.sku')} required><Input value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} /></Field>
        <Field label={t('driver.category')} required>
          <Select value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label={t('prod.cylinderSizeKgOf')} required><Input inputMode="decimal" value={f.cylinderSizeKg} onChange={num('cylinderSizeKg')} /></Field>
        <Field label={t('prod.actualDeliveryWeightPer')} required hint={t('prod.fullCylinderIncludingThe')}><Input inputMode="decimal" value={f.deliveryWeightKg} onChange={num('deliveryWeightKg')} /></Field>
        <Field label={t('prod.unitPriceRwf')} required><Input inputMode="decimal" value={f.unitPrice} onChange={num('unitPrice')} /></Field>
        <Field label={t('prod.lowStockAlertAt')} hint={t('prod.leaveBlankForThe')}><Input inputMode="numeric" value={f.lowStockThreshold} onChange={num('lowStockThreshold')} /></Field>
        <Field label={t('ordersList.status')}>
          <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="ACTIVE">{t('prod.activeOrderable')}</option>
            <option value="INACTIVE">{t('prod.inactiveHidden')}</option>
            <option value="DISCONTINUED">{t('prod.discontinued')}</option>
          </Select>
        </Field>
        <Field label={t('prod.displayOrder')}><Input inputMode="numeric" value={f.sortOrder} onChange={num('sortOrder')} /></Field>
        <Field label={t('prod.description')} className="sm:col-span-2"><Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      </div>
      {product && <Alert tone="info" className="mt-4">{t('prod.priceAndWeightChanges')}</Alert>}
      {history.data?.history.length > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-xs font-semibold text-ink-500 uppercase">{t('prod.priceHistory')}</p>
          <ul className="space-y-1 text-xs text-ink-600">
            {history.data.history.map((h: any) => <li key={h.id}>{fmtDateTime(h.createdAt)} · {h.oldPrice ? `${formatMoney(h.oldPrice)} → ` : ''}{formatMoney(h.newPrice)} · {h.changedBy ?? t('od.system')}</li>)}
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
    onSuccess: () => { toast.success(t('prod.categorySaved')); setName(''); setDescription(''); qc.invalidateQueries({ queryKey: ['categories'] }); },
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title={t('prod.productCategories')} footer={<Button variant="secondary" onClick={onClose}>{t('prod.done')}</Button>}>
      <ul className="mb-4 divide-y divide-ink-100 rounded-lg border border-ink-200">
        {categories.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
            <span>{c.name}{c.description && <span className="block text-xs text-ink-500">{c.description}</span>}</span>
            <Checkbox label={t('ordersList.active')} checked={c.active} onChange={(v) => save.mutate({ id: c.id, name: c.name, description: c.description, sortOrder: c.sortOrder, active: v })} />
          </li>
        ))}
      </ul>
      <div className="grid gap-2">
        <Field label={t('prod.newCategory')}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('prod.eGLpgRefill')} /></Field>
        <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('prod.descriptionOptional')} />
        <Button disabled={name.trim().length < 2} loading={save.isPending} onClick={() => save.mutate({ name, description: description || null, sortOrder: categories.length + 1, active: true })}>{t('prod.addCategory')}</Button>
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
      toast.success(t('prod.imageUploaded'));
      qc.invalidateQueries({ queryKey: ['admin-products'] });
    } catch (e) {
      toast.error(e);
    }
  };
  const cl = categories.data?.categories ?? [];
  return (
    <div>
      <PageHeader
        title={t('nav.products')}
        subtitle={t('prod.cylinderSizesPricesAnd')}
        actions={<><Button variant="secondary" icon={Tags} onClick={() => setCats(true)}>{t('prod.categories')}</Button><Button icon={Plus} disabled={!cl.length} onClick={() => setEdit('new')}>{t('prod.newProduct')}</Button></>}
      />
      {!cl.length && !categories.isLoading && <Alert tone="info" className="mb-4">{t('prod.createAProductCategory')}</Alert>}
      <Card>
        {q.isLoading ? <LoadingBlock /> : q.error ? <ErrorState error={q.error} /> : !q.data.products.length ? (
          <EmptyState icon={Cylinder} title={t('prod.noProductsYet')} description={t('prod.addTheLpgProducts')} />
        ) : (
          <DataTable
            rows={q.data.products}
            rowKey={(p: any) => p.id}
            columns={[
              { key: 'img', header: '', cell: (p: any) => (p.imagePath ? <img src={p.imagePath} alt="" className="size-10 rounded-md border border-ink-200 object-contain" /> : <span className="grid size-10 place-items-center rounded-md bg-ink-100"><Cylinder className="size-5 text-ink-400" /></span>) },
              { key: 'n', header: t('enum.issueCategory.PRODUCT'), cell: (p: any) => <div><p className="font-medium">{p.name}</p><p className="text-xs text-ink-500">{p.sku} · {p.category}</p></div> },
              { key: 's', header: t('prod.size'), align: 'right', cell: (p: any) => formatWeight(p.cylinderSizeKg) },
              { key: 'w', header: t('prod.deliveryWeight'), align: 'right', cell: (p: any) => formatWeight(p.deliveryWeightKg) },
              { key: 'p', header: t('prod.price'), align: 'right', cell: (p: any) => <span className="font-medium">{formatMoney(p.unitPrice)}</span> },
              { key: 'st', header: t('prod.stockAvailable'), align: 'right', cell: (p: any) => <span className={p.lowStock ? 'font-medium text-amber-700' : ''}>{p.availableQty} <span className="text-xs text-ink-400">/ {p.physicalQty}</span></span> },
              { key: 'status', header: t('ordersList.status'), cell: (p: any) => <Badge tone={p.status === 'ACTIVE' ? 'green' : 'gray'}>{p.status.toLowerCase()}</Badge> },
              { key: 'a', header: '', cell: (p: any) => <span className="flex justify-end gap-1"><IconButton icon={ImageUp} label={t('prod.uploadImage')} onClick={() => { setUploadFor(p.id); fileRef.current?.click(); }} /><IconButton icon={Pencil} label={t('common.edit')} onClick={() => setEdit(p)} /></span> },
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
