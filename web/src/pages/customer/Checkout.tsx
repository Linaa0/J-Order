import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Banknote, CalendarDays, CreditCard, MapPin, Plus, Smartphone, Trash2 } from 'lucide-react';
import { calculateOrderTotals, formatMoney, formatWeight, haversineKm, timeToMinutes } from '@jgo/shared';
import { api, ApiError, newIdempotencyKey } from '../../lib/api';
import { useCart } from '../../lib/cart';
import { useConfig } from '../../lib/branding';
import { addDays, fmtDate, kigaliToday } from '../../lib/format';
import { LocationPicker } from '../../components/MapView';
import { Alert, Button, Card, Checkbox, Field, Input, LoadingBlock, PageHeader, Textarea, cx } from '../../components/ui';
import { DistrictSelect } from '../../components/flow';
import { QtyStepper, useCatalogue } from './Shop';
import { t } from '../../lib/i18n';

const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const methodIcon = { MOBILE_MONEY: Smartphone, BANK_TRANSFER: CreditCard, CASH: Banknote, OTHER: CreditCard } as const;

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <Card>
      <div className="flex items-center gap-2.5 border-b border-ink-100 px-4 py-3">
        <span className="grid size-6 place-items-center rounded-full bg-brand text-xs font-semibold text-white">{n}</span>
        <h2 className="text-sm font-semibold">{title}</h2>
      </div>
      <div className="p-4">{children}</div>
    </Card>
  );
}

export default function Checkout() {
  const cart = useCart();
  const nav = useNavigate();
  const qc = useQueryClient();
  const cfg = useConfig();
  const catalogue = useCatalogue();
  const addresses = useQuery({ queryKey: ['addresses'], queryFn: () => api.get<{ addresses: any[] }>('/customer/addresses') });
  const methods = useQuery({ queryKey: ['payment-methods'], queryFn: () => api.get<{ methods: any[] }>('/public/payment-methods') });

  const [addressId, setAddressId] = useState<number | 'new' | null>(null);
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [newAddr, setNewAddr] = useState({ label: t('Delivery point'), addressLine: '', district: '', sector: '', landmark: '', save: true });
  const [date, setDate] = useState<string | null>(null);
  const [win, setWin] = useState<{ start: string; end: string } | null>(null);
  const [instructions, setInstructions] = useState('');
  const [methodId, setMethodId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [idemKey] = useState(newIdempotencyKey);

  const products = catalogue.data?.products ?? [];
  const lines = cart.lines.map((l) => ({ ...l, p: products.find((p) => p.id === l.productId) })).filter((l) => l.p);
  const addrList = addresses.data?.addresses ?? [];
  const effectiveAddressId = addressId ?? (addrList.find((a) => a.isDefault)?.id ?? addrList[0]?.id ?? 'new');
  const effectiveMethod = methodId ?? methods.data?.methods[0]?.id ?? null;

  const today = kigaliToday();
  const days = useMemo(() => {
    const out: { date: string; closed: boolean }[] = [];
    for (let i = 0; i <= Math.min(cfg.scheduling.maxDaysAhead, 13); i++) {
      const d = addDays(today, i);
      const dow = DOW[new Date(`${d}T00:00:00Z`).getUTCDay()];
      out.push({ date: d, closed: !!cfg.scheduling.businessHours[dow]?.closed });
    }
    return out;
  }, [today, cfg.scheduling]);
  const nowMin = (() => {
    const d = new Date(Date.now() + 2 * 3600_000);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  })();
  const windowAvailable = (w: { start: string; end: string }) => date !== today || nowMin <= timeToMinutes(w.end) - cfg.scheduling.minLeadTimeHours * 60;

  const point = effectiveAddressId === 'new' ? pin : (() => {
    const a = addrList.find((x) => x.id === effectiveAddressId);
    return a ? { lat: Number(a.latitude), lng: Number(a.longitude) } : null;
  })();
  const totals = lines.length
    ? calculateOrderTotals(
        lines.map((l) => ({ productId: l.p!.id, quantity: l.quantity, unitPrice: l.p!.unitPrice, unitWeightKg: l.p!.deliveryWeightKg })),
        cfg.deliveryFees,
        point && cfg.depot ? haversineKm(point, cfg.depot) : null,
      )
    : null;

  if (catalogue.isLoading || addresses.isLoading || methods.isLoading) return <LoadingBlock rows={8} />;
  if (!cart.lines.length) return <Navigate to="/app/shop" replace />;
  const method = methods.data?.methods.find((m) => m.id === effectiveMethod);

  const submit = async () => {
    setError(null);
    if (effectiveAddressId === 'new' && (!pin || newAddr.addressLine.trim().length < 3)) {
      setError(t('Pin your delivery location on the map and enter the address.'));
      return;
    }
    if (!effectiveMethod) return setError(t('Choose a payment method.'));
    setBusy(true);
    try {
      const r = await api.post<{ order: { id: number; orderNumber: string } }>('/customer/orders', {
        items: cart.lines,
        addressId: effectiveAddressId === 'new' ? null : effectiveAddressId,
        newAddress:
          effectiveAddressId === 'new'
            ? { label: newAddr.label, addressLine: newAddr.addressLine, district: newAddr.district || null, sector: newAddr.sector || null, landmark: newAddr.landmark || null, latitude: pin!.lat, longitude: pin!.lng, save: newAddr.save }
            : null,
        preferredDate: date,
        preferredWindowStart: win?.start ?? null,
        preferredWindowEnd: win?.end ?? null,
        deliveryInstructions: instructions || null,
        paymentMethodId: effectiveMethod,
        idempotencyKey: idemKey,
      });
      cart.clear();
      qc.invalidateQueries({ queryKey: ['customer-dashboard'] });
      qc.invalidateQueries({ queryKey: ['catalogue'] });
      nav(`/app/orders/${r.order.id}?placed=1`, { replace: true });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Could not place the order.'));
      if (e instanceof ApiError && e.code === 'INSUFFICIENT_STOCK') qc.invalidateQueries({ queryKey: ['catalogue'] });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={t('Checkout')}
        back={
          <Link to="/app/shop" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800">
            <ArrowLeft className="size-4" />{' '}{t('Back to products')}</Link>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <Section n={1} title={t('Products')}>
            <ul className="divide-y divide-ink-100">
              {lines.map((l) => (
                <li key={l.productId} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{l.p!.name}</p>
                    <p className="tabular text-xs text-ink-500">
                      {t('{unitPrice} each · {deliveryWeightKg} each', { unitPrice: formatMoney(l.p!.unitPrice), deliveryWeightKg: formatWeight(l.p!.deliveryWeightKg) })}</p>
                  </div>
                  <QtyStepper value={l.quantity} max={Math.min(l.p!.available, cfg.orders.maxQuantityPerLine)} onChange={(v) => cart.set(l.productId, v)} size="sm" />
                  <p className="tabular w-24 text-right text-sm font-medium">{formatMoney(Number(l.p!.unitPrice) * l.quantity)}</p>
                  <button aria-label={t('Remove {name}', { name: l.p!.name })} className="grid size-8 place-items-center rounded-lg text-ink-400 hover:bg-red-50 hover:text-red-600" onClick={() => cart.set(l.productId, 0)}>
                    <Trash2 className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
            <Link to="/app/shop" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">
              <Plus className="size-4" />{' '}{t('Add another size')}</Link>
          </Section>

          <Section n={2} title={t('Delivery address')}>
            <div className="grid gap-3 sm:grid-cols-2">
              {addrList.map((a) => (
                <button
                  key={a.id}
                  onClick={() => setAddressId(a.id)}
                  className={cx('focus-ring rounded-xl border p-3 text-left transition', effectiveAddressId === a.id ? 'border-brand bg-brand/5 ring-1 ring-brand' : 'border-ink-200 hover:border-ink-300')}
                >
                  <p className="flex items-center gap-1.5 text-sm font-medium">
                    <MapPin className="size-4 text-brand" /> {a.label}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-600">{a.addressLine}</p>
                  {a.landmark && <p className="text-xs text-ink-400">{a.landmark}</p>}
                </button>
              ))}
              <button
                onClick={() => setAddressId('new')}
                className={cx('focus-ring flex items-center justify-center gap-2 rounded-xl border border-dashed p-3 text-sm font-medium transition', effectiveAddressId === 'new' ? 'border-brand bg-brand/5 text-brand' : 'border-ink-300 text-ink-600 hover:border-ink-400')}
              >
                <Plus className="size-4" />{' '}{t('New location')}</button>
            </div>
            {effectiveAddressId === 'new' && (
              <div className="mt-4 space-y-3">
                <LocationPicker value={pin} onChange={setPin} className="h-64" />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t('Address / street')} required className="sm:col-span-2">
                    <Input value={newAddr.addressLine} onChange={(e) => setNewAddr({ ...newAddr, addressLine: e.target.value })} placeholder={t('e.g. KG 7 Ave, house 12')} />
                  </Field>
                  <Field label={t('District')} hint={t('Tells us if you are in Kigali or outside.')}>
                    <DistrictSelect value={newAddr.district ?? ''} onChange={(v) => setNewAddr({ ...newAddr, district: v })} />
                  </Field>
                  <Field label={t('Sector')}>
                    <Input value={newAddr.sector} onChange={(e) => setNewAddr({ ...newAddr, sector: e.target.value })} />
                  </Field>
                  <Field label={t('Landmark / directions')} className="sm:col-span-2">
                    <Input value={newAddr.landmark} onChange={(e) => setNewAddr({ ...newAddr, landmark: e.target.value })} />
                  </Field>
                </div>
                <Checkbox label={t('Save this location for next time')} checked={newAddr.save} onChange={(v) => setNewAddr({ ...newAddr, save: v })} />
              </div>
            )}
          </Section>

          <Section n={3} title={t('Delivery date & time')}>
            <div className="scroll-thin -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              <button onClick={() => { setDate(null); setWin(null); }} className={cx('focus-ring shrink-0 rounded-xl border px-3 py-2 text-left text-sm', date === null ? 'border-brand bg-brand/5 ring-1 ring-brand' : 'border-ink-200')}>
                <span className="block font-medium">{t('Earliest')}</span>
                <span className="block text-xs text-ink-500">{t('available')}</span>
              </button>
              {days.map((d) => (
                <button
                  key={d.date}
                  disabled={d.closed}
                  onClick={() => { setDate(d.date); setWin(null); }}
                  className={cx('focus-ring w-[72px] shrink-0 rounded-xl border px-2 py-2 text-center text-sm disabled:cursor-not-allowed disabled:opacity-40', date === d.date ? 'border-brand bg-brand/5 ring-1 ring-brand' : 'border-ink-200')}
                >
                  <span className="block text-xs text-ink-500">{d.date === today ? t('Today') : fmtDate(d.date, { weekdayOnly: true })}</span>
                  <span className="block font-semibold">{fmtDate(d.date, { noYear: true })}</span>
                </button>
              ))}
            </div>
            {date && (
              <div className="mt-4">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-ink-600">
                  <CalendarDays className="size-3.5" />{' '}{t('Preferred time window')}</p>
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => setWin(null)} className={cx('focus-ring rounded-lg border px-3 py-1.5 text-sm', !win ? 'border-brand bg-brand/5 text-brand' : 'border-ink-200')}>{t('Any time')}</button>
                  {cfg.scheduling.deliveryWindows.map((w) => (
                    <button
                      key={w.start}
                      disabled={!windowAvailable(w)}
                      onClick={() => setWin(w)}
                      className={cx('focus-ring tabular rounded-lg border px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-40', win?.start === w.start ? 'border-brand bg-brand/5 text-brand' : 'border-ink-200')}
                    >
                      {w.start}–{w.end}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <Field label={t('Delivery instructions')} className="mt-4" hint={t('Gate code, who to ask for, where to leave empty cylinders…')}>
              <Textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={2} maxLength={500} />
            </Field>
          </Section>

          <Section n={4} title={t('Payment method')}>
            <div className="grid gap-3 sm:grid-cols-2">
              {methods.data?.methods.map((m) => {
                const Icon = methodIcon[m.kind as keyof typeof methodIcon] ?? CreditCard;
                return (
                  <button key={m.id} onClick={() => setMethodId(m.id)} className={cx('focus-ring flex items-start gap-3 rounded-xl border p-3 text-left transition', effectiveMethod === m.id ? 'border-brand bg-brand/5 ring-1 ring-brand' : 'border-ink-200 hover:border-ink-300')}>
                    <Icon className="mt-0.5 size-5 text-brand" />
                    <span>
                      <span className="block text-sm font-medium">{t(m.name)}</span>
                      <span className="block text-xs text-ink-500">{m.kind === 'CASH' ? t('Pay at our office in Kacyiru') : t('Pay, then send us the transaction reference')}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {method?.instructions && (
              <Alert tone="info" className="mt-3" title={t('How to pay with {method}', { method: t(method.name) })}>
                <span className="whitespace-pre-line">{t(method.instructions)}</span>
              </Alert>
            )}
            {method && (
              <p className="mt-3 text-xs text-ink-500">{t('After placing your order you can submit your payment reference from the order page. Our finance team verifies every payment.')}</p>
            )}
          </Section>
        </div>

        <aside className="lg:sticky lg:top-20 lg:self-start">
          <Card className="p-4">
            <h2 className="text-sm font-semibold">{t('Order summary')}</h2>
            {totals && (
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between text-ink-600">
                  <dt>{t('Total cylinders')}</dt>
                  <dd className="tabular">{totals.totalQuantity}</dd>
                </div>
                <div className="flex justify-between text-ink-600">
                  <dt>{t('Total delivery weight')}</dt>
                  <dd className="tabular">{formatWeight(totals.totalWeightKg)}</dd>
                </div>
                <div className="flex justify-between text-ink-600">
                  <dt>{t('Subtotal')}</dt>
                  <dd className="tabular">{formatMoney(totals.subtotal)}</dd>
                </div>
                <div className="flex justify-between text-ink-600">
                  <dt>{t('Delivery fee')}</dt>
                  <dd className="tabular">{cfg.deliveryFees.mode === 'NONE' ? t('Free') : formatMoney(totals.deliveryFee)}</dd>
                </div>
                <div className="flex justify-between border-t border-ink-100 pt-2 text-base font-semibold">
                  <dt>{t('Total')}</dt>
                  <dd className="tabular">{formatMoney(totals.total)}</dd>
                </div>
              </dl>
            )}
            {cfg.deliveryFees.mode === 'PER_KM' && <p className="mt-2 text-xs text-ink-500">{t('Distance-based fee is an estimate; the final fee is calculated when you place the order.')}</p>}
            {error && <Alert tone="error" className="mt-4">{error}</Alert>}
            <Button className="mt-4 h-12 w-full rounded-full" size="lg" variant="accent" loading={busy} onClick={submit}>{t('Place order')}</Button>
            <p className="mt-2 text-center text-xs text-ink-500">{t('Our sales team accepts your order, then finance confirms your payment before it leaves the store.')}</p>
          </Card>
        </aside>
      </div>
    </div>
  );
}
