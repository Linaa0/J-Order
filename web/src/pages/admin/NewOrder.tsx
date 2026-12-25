import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, MapPin, Phone, Plus, UserPlus, Weight } from 'lucide-react';
import { calculateOrderTotals, formatMoney, formatWeight, haversineKm } from '@jgo/shared';
import { api, ApiError, newIdempotencyKey, qs } from '../../lib/api';
import { useConfig } from '../../lib/branding';
import { addDays, displayEmail, kigaliToday } from '../../lib/format';
import { LocationPicker } from '../../components/MapView';
import { QtyStepper, useCatalogue } from '../customer/Shop';
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Modal, PageHeader, SearchInput, Select, Textarea, cx, useToast } from '../../components/ui';
import { t } from '../../lib/i18n';

interface AddrForm {
  label: string;
  addressLine: string;
  district: string;
  sector: string;
  landmark: string;
}
const emptyAddr: AddrForm = { label: t('Delivery point'), addressLine: '', district: '', sector: '', landmark: '' };

function AddressFields({ v, set }: { v: AddrForm; set: (v: AddrForm) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t('Label')} required><Input value={v.label} onChange={(e) => set({ ...v, label: e.target.value })} /></Field>
      <Field label={t('Address / street')} required><Input value={v.addressLine} onChange={(e) => set({ ...v, addressLine: e.target.value })} placeholder={t('e.g. KG 7 Ave, house 12')} /></Field>
      <Field label={t('District')}><Input value={v.district} onChange={(e) => set({ ...v, district: e.target.value })} /></Field>
      <Field label={t('Sector')}><Input value={v.sector} onChange={(e) => set({ ...v, sector: e.target.value })} /></Field>
      <Field label={t('Landmark / directions')} className="sm:col-span-2"><Input value={v.landmark} onChange={(e) => set({ ...v, landmark: e.target.value })} /></Field>
    </div>
  );
}
const addrBody = (v: AddrForm, pin: { lat: number; lng: number }) => ({ label: v.label, addressLine: v.addressLine, district: v.district || null, sector: v.sector || null, landmark: v.landmark || null, latitude: pin.lat, longitude: pin.lng });

function NewCustomerModal({ onClose, onCreated }: { onClose: () => void; onCreated: (c: { id: number; displayName: string }) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ customerType: 'INDIVIDUAL', fullName: '', businessName: '', phone: '', email: '', tin: '', purchaseCode: '' });
  const [addr, setAddr] = useState<AddrForm>({ ...emptyAddr, label: t('Home') });
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () =>
      api.post('/admin/customers', {
        ...f,
        businessName: f.customerType === 'BUSINESS' ? f.businessName : null,
        email: f.email || null,
        tin: f.tin || null,
        purchaseCode: f.purchaseCode || null,
        address: pin && addr.addressLine.trim().length >= 3 ? addrBody(addr, pin) : null,
      }),
    onSuccess: (r: any) => {
      toast.success(t('{name} registered', { name: r.customer.displayName }));
      onCreated(r.customer);
    },
    onError: (e) => {
      if (e instanceof ApiError) setErrors(e.fields);
      toast.error(e);
    },
  });
  const business = f.customerType === 'BUSINESS';
  return (
    <Modal open onClose={onClose} size="lg" title={t('Register customer')} description={t('For customers who order by phone or at the depot. E-mail is optional — with an e-mail the customer can later use “Forgot password” to order online.')} footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('Register customer')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Type')}>
          <Select value={f.customerType} onChange={(e) => setF({ ...f, customerType: e.target.value })}>
            <option value="INDIVIDUAL">{t('Individual / household')}</option>
            <option value="BUSINESS">{t('Business')}</option>
          </Select>
        </Field>
        {business && <Field label={t('Business name')} required error={errors.businessName}><Input value={f.businessName} onChange={(e) => setF({ ...f, businessName: e.target.value })} /></Field>}
        <Field label={business ? t('Contact person') : t('Full name')} required error={errors.fullName}><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
        <Field label={t('Phone')} required error={errors.phone}><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder={t('+250 78X XXX XXX')} /></Field>
        <Field label={t('E-mail (optional)')} error={errors.email}><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="TIN" error={errors.tin}><Input inputMode="numeric" value={f.tin} onChange={(e) => setF({ ...f, tin: e.target.value })} /></Field>
        <Field label={t('Purchase code')}><Input value={f.purchaseCode} onChange={(e) => setF({ ...f, purchaseCode: e.target.value })} /></Field>
      </div>
      <p className="mt-5 mb-2 text-sm font-medium">{t('Delivery location')}{' '}<span className="font-normal text-ink-500">{t('(you can add it later)')}</span></p>
      <LocationPicker value={pin} onChange={setPin} className="h-56" />
      <div className="mt-3"><AddressFields v={addr} set={setAddr} /></div>
    </Modal>
  );
}

function NewAddressModal({ customerId, onClose, onCreated }: { customerId: number; onClose: () => void; onCreated: (id: number) => void }) {
  const toast = useToast();
  const [addr, setAddr] = useState<AddrForm>(emptyAddr);
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const m = useMutation({
    mutationFn: () => api.post(`/admin/customers/${customerId}/addresses`, addrBody(addr, pin!)),
    onSuccess: (r: any) => onCreated(r.address.id),
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} size="lg" title={t('Add delivery location')} footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button disabled={!pin || addr.addressLine.trim().length < 3} loading={m.isPending} onClick={() => m.mutate()}>{t('Save location')}</Button></>}>
      <p className="mb-2 text-sm text-ink-600">{t('Ask the customer for a nearby landmark, then drop the pin as precisely as possible.')}</p>
      <LocationPicker value={pin} onChange={setPin} className="h-64" />
      <div className="mt-3"><AddressFields v={addr} set={setAddr} /></div>
    </Modal>
  );
}

export default function NewOrder() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const cfg = useConfig();
  const [search, setSearch] = useState('');
  const [customer, setCustomer] = useState<any>(null);
  const [newCustomer, setNewCustomer] = useState(false);
  const [newAddress, setNewAddress] = useState(false);
  const [addressId, setAddressId] = useState<number | null>(null);
  const [qty, setQty] = useState<Record<number, number>>({});
  const [date, setDate] = useState('');
  const [win, setWin] = useState('');
  const [methodId, setMethodId] = useState('');
  const [instructions, setInstructions] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [idem] = useState(newIdempotencyKey);

  const results = useQuery({ queryKey: ['customer-search', search], queryFn: () => api.get(`/admin/customers${qs({ q: search, pageSize: 8 })}`), enabled: search.trim().length >= 2 && !customer });
  const addresses = useQuery({ queryKey: ['customer-addresses', customer?.id], queryFn: () => api.get(`/admin/customers/${customer.id}/addresses`), enabled: !!customer });
  const catalogue = useCatalogue();
  const methods = useQuery({ queryKey: ['payment-methods'], queryFn: () => api.get('/public/payment-methods') });

  const addrList: any[] = addresses.data?.addresses ?? [];
  const selectedAddressId = addressId ?? addrList[0]?.id ?? null;
  const selectedAddress = addrList.find((a) => a.id === selectedAddressId);
  const products = catalogue.data?.products ?? [];
  const lines = products.filter((p) => (qty[p.id] ?? 0) > 0).map((p) => ({ p, quantity: qty[p.id] }));
  const totals = useMemo(
    () =>
      lines.length
        ? calculateOrderTotals(
            lines.map((l) => ({ productId: l.p.id, quantity: l.quantity, unitPrice: l.p.unitPrice, unitWeightKg: l.p.deliveryWeightKg })),
            cfg.deliveryFees,
            selectedAddress && cfg.depot ? haversineKm({ lat: Number(selectedAddress.latitude), lng: Number(selectedAddress.longitude) }, cfg.depot) : null,
          )
        : null,
    [lines, cfg, selectedAddress],
  );
  const effectiveMethod = methodId || String(methods.data?.methods[0]?.id ?? '');

  const submit = useMutation({
    mutationFn: () => {
      const [ws, we] = win ? win.split('-') : [null, null];
      return api.post('/admin/orders', {
        customerId: customer.id,
        items: lines.map((l) => ({ productId: l.p.id, quantity: l.quantity })),
        addressId: selectedAddressId,
        preferredDate: date || null,
        preferredWindowStart: ws,
        preferredWindowEnd: we,
        paymentMethodId: Number(effectiveMethod),
        deliveryInstructions: instructions || null,
        staffNote: note || null,
        idempotencyKey: idem,
      });
    },
    onSuccess: (r: any) => {
      toast.success(t('Order {order} created', { order: r.order.orderNumber }));
      qc.invalidateQueries({ queryKey: ['admin-orders'] });
      nav(`/admin/orders/${r.order.id}`);
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : t('Could not create the order')),
  });

  return (
    <div className="max-w-6xl">
      <PageHeader
        back={<Link to="/admin/orders" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800"><ArrowLeft className="size-4" />{' '}{t('Orders')}</Link>}
        title={t('New order')}
        subtitle={t('Take an order by phone or at the depot. Prices, stock and scheduling rules are the same as online orders.')}
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          <Card>
            <CardHeader title={t('1 · Customer')} actions={!customer && <Button size="sm" variant="secondary" icon={UserPlus} onClick={() => setNewCustomer(true)}>{t('Register new customer')}</Button>} />
            <div className="p-4">
              {customer ? (
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{customer.displayName}</p>
                    <p className="text-sm text-ink-500"><Phone className="mr-1 inline size-3.5" />{customer.phone ?? ''} {displayEmail(customer.email) && `· ${displayEmail(customer.email)}`}</p>
                    {customer.verificationStatus && customer.verificationStatus !== 'VERIFIED' && <Badge tone="amber" className="mt-1">{t('Unverified')}</Badge>}
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => { setCustomer(null); setAddressId(null); }}>{t('Change')}</Button>
                </div>
              ) : (
                <>
                  <SearchInput value={search} onChange={setSearch} placeholder={t('Search by name, phone, TIN or e-mail')} />
                  {search.trim().length >= 2 && (
                    <ul className="mt-2 divide-y divide-ink-100 rounded-lg border border-ink-200">
                      {results.data?.rows.map((c: any) => (
                        <li key={c.id}>
                          <button className="w-full px-3 py-2 text-left text-sm hover:bg-ink-50" onClick={() => setCustomer(c)}>
                            <span className="font-medium">{c.displayName}</span> <span className="text-ink-500">· {c.phone}</span>
                          </button>
                        </li>
                      ))}
                      {results.data && !results.data.rows.length && <li className="px-3 py-3 text-sm text-ink-500">{t('No match.')}{' '}<button className="font-medium text-brand hover:underline" onClick={() => setNewCustomer(true)}>{t('Register a new customer')}</button></li>}
                    </ul>
                  )}
                </>
              )}
            </div>
          </Card>

          {customer && (
            <Card>
              <CardHeader title={t('2 · Delivery location')} actions={<Button size="sm" variant="secondary" icon={Plus} onClick={() => setNewAddress(true)}>{t('Add location')}</Button>} />
              <div className="grid gap-2 p-4 sm:grid-cols-2">
                {addrList.map((a) => (
                  <button key={a.id} onClick={() => setAddressId(a.id)} className={cx('focus-ring rounded-xl border p-3 text-left', selectedAddressId === a.id ? 'border-brand bg-brand/5 ring-1 ring-brand' : 'border-ink-200')}>
                    <p className="flex items-center gap-1.5 text-sm font-medium"><MapPin className="size-4 text-brand" />{a.label}</p>
                    <p className="text-xs text-ink-600">{a.addressLine}</p>
                    {a.landmark && <p className="text-xs text-ink-400">{a.landmark}</p>}
                  </button>
                ))}
                {!addrList.length && !addresses.isLoading && <Alert tone="warning" className="sm:col-span-2">{t('This customer has no saved location yet — add one to continue.')}</Alert>}
              </div>
            </Card>
          )}

          {customer && (
            <Card>
              <CardHeader title={t('3 · Products')} />
              <ul className="divide-y divide-ink-100">
                {products.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{p.name}</p>
                      <p className="text-xs text-ink-500"><Weight className="mr-1 inline size-3" />{formatWeight(p.deliveryWeightKg)} · {t('{n} in stock', { n: p.available })}</p>
                    </div>
                    <span className="tabular w-24 text-right text-sm">{formatMoney(p.unitPrice)}</span>
                    <QtyStepper value={qty[p.id] ?? 0} max={Math.min(p.available, cfg.orders.maxQuantityPerLine)} onChange={(v) => setQty((q) => ({ ...q, [p.id]: v }))} size="sm" />
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {customer && (
            <Card>
              <CardHeader title={t('4 · Schedule & payment')} />
              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <Field label={t('Delivery date')} hint={t('Leave empty for the earliest available')}><Input type="date" min={kigaliToday()} max={addDays(kigaliToday(), cfg.scheduling.maxDaysAhead)} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
                <Field label={t('Time window')}>
                  <Select value={win} onChange={(e) => setWin(e.target.value)}>
                    <option value="">{t('Any time')}</option>
                    {cfg.scheduling.deliveryWindows.map((w) => <option key={w.start} value={`${w.start}-${w.end}`}>{w.start}–{w.end}</option>)}
                  </Select>
                </Field>
                <Field label={t('Payment method')} className="sm:col-span-2">
                  <Select value={effectiveMethod} onChange={(e) => setMethodId(e.target.value)}>
                    {methods.data?.methods.map((m: any) => <option key={m.id} value={m.id}>{t(m.name)}</option>)}
                  </Select>
                </Field>
                <Field label={t('Delivery instructions (visible to the driver)')} className="sm:col-span-2"><Textarea rows={2} value={instructions} onChange={(e) => setInstructions(e.target.value)} /></Field>
                <Field label={t('Internal note (staff only)')} className="sm:col-span-2"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              </div>
            </Card>
          )}
        </div>

        <aside className="lg:sticky lg:top-20 lg:self-start">
          <Card className="p-4">
            <h2 className="text-sm font-semibold">{t('Summary')}</h2>
            {totals ? (
              <dl className="tabular mt-3 space-y-1.5 text-sm">
                {lines.map((l) => <div key={l.p.id} className="flex justify-between text-ink-600"><dt>{l.quantity} × {l.p.name}</dt><dd>{formatMoney(Number(l.p.unitPrice) * l.quantity)}</dd></div>)}
                <div className="flex justify-between border-t border-ink-100 pt-2 text-ink-600"><dt>{t('Weight')}</dt><dd>{formatWeight(totals.totalWeightKg)}</dd></div>
                <div className="flex justify-between text-ink-600"><dt>{t('Delivery fee')}</dt><dd>{formatMoney(totals.deliveryFee)}</dd></div>
                <div className="flex justify-between text-base font-semibold"><dt>{t('Total')}</dt><dd>{formatMoney(totals.total)}</dd></div>
              </dl>
            ) : (
              <p className="mt-3 text-sm text-ink-500">{customer ? t('Add products to see the total.') : t('Choose or register the customer first.')}</p>
            )}
            {error && <Alert tone="error" className="mt-3">{error}</Alert>}
            <Button className="mt-4 w-full" size="lg" variant="accent" disabled={!customer || !selectedAddressId || !lines.length} loading={submit.isPending} onClick={() => { setError(null); submit.mutate(); }}>{t('Create order')}</Button>
            <p className="mt-2 text-center text-xs text-ink-500">{t('The order arrives on the Sales desk like any online order.')}</p>
          </Card>
        </aside>
      </div>

      {newCustomer && (
        <NewCustomerModal
          onClose={() => setNewCustomer(false)}
          onCreated={(c) => {
            setNewCustomer(false);
            setCustomer({ ...c, phone: undefined });
            qc.invalidateQueries({ queryKey: ['customer-addresses'] });
          }}
        />
      )}
      {newAddress && customer && (
        <NewAddressModal
          customerId={customer.id}
          onClose={() => setNewAddress(false)}
          onCreated={(id) => {
            setNewAddress(false);
            setAddressId(id);
            qc.invalidateQueries({ queryKey: ['customer-addresses', customer.id] });
          }}
        />
      )}
    </div>
  );
}
