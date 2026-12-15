import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Cylinder, Minus, Plus, ShoppingCart, Weight } from 'lucide-react';
import { calculateOrderTotals, formatMoney, formatWeight } from '@jgo/shared';
import { api } from '../../lib/api';
import { useCart } from '../../lib/cart';
import { useConfig } from '../../lib/branding';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, cx } from '../../components/ui';
import { t } from '../../i18n';

export interface CatalogueProduct {
  id: number;
  sku: string;
  name: string;
  description: string | null;
  imagePath: string | null;
  category: string;
  cylinderSizeKg: string;
  deliveryWeightKg: string;
  unitPrice: string;
  available: number;
  inStock: boolean;
}

export function useCatalogue() {
  return useQuery({ queryKey: ['catalogue'], queryFn: () => api.get<{ products: CatalogueProduct[] }>('/public/catalogue'), staleTime: 30_000 });
}

export function QtyStepper({ value, max, onChange, size = 'md' }: { value: number; max: number; onChange: (v: number) => void; size?: 'sm' | 'md' }) {
  const h = size === 'sm' ? 'h-8' : 'h-10';
  return (
    <div className={cx('inline-flex items-center rounded-lg border border-ink-200 bg-white', h)}>
      <button type="button" aria-label={t('shop.decrease')} className={cx('grid place-items-center text-ink-600 hover:bg-ink-50 disabled:opacity-40', size === 'sm' ? 'w-8' : 'w-10', h)} disabled={value <= 0} onClick={() => onChange(value - 1)}>
        <Minus className="size-4" />
      </button>
      <input
        aria-label={t('orders.qty')}
        inputMode="numeric"
        className={cx('tabular w-12 border-x border-ink-200 text-center text-sm font-medium focus:outline-none', h)}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/\D/g, '') || 0);
          onChange(Math.min(max, n));
        }}
      />
      <button type="button" aria-label={t('shop.increase')} className={cx('grid place-items-center text-ink-600 hover:bg-ink-50 disabled:opacity-40', size === 'sm' ? 'w-8' : 'w-10', h)} disabled={value >= max} onClick={() => onChange(value + 1)}>
        <Plus className="size-4" />
      </button>
    </div>
  );
}

export default function Shop() {
  const q = useCatalogue();
  const cart = useCart();
  const nav = useNavigate();
  const { orders, deliveryFees } = useConfig();
  const products = q.data?.products ?? [];
  const lines = cart.lines.map((l) => ({ line: l, p: products.find((p) => p.id === l.productId) })).filter((x) => x.p);
  const totals = lines.length
    ? calculateOrderTotals(
        lines.map(({ line, p }) => ({ productId: p!.id, quantity: line.quantity, unitPrice: p!.unitPrice, unitWeightKg: p!.deliveryWeightKg })),
        deliveryFees,
      )
    : null;
  const categories = [...new Set(products.map((p) => p.category))];

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <div>
        <PageHeader title={t('shop.title')} subtitle={t('shop.subtitle')} />
        {q.isLoading ? (
          <LoadingBlock />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !products.length ? (
          <EmptyState icon={Cylinder} title={t('shop.noProducts')} description={t('shop.noProductsBody')} />
        ) : (
          categories.map((c) => (
            <section key={c} className="mb-8">
              <h2 className="mb-3 text-sm font-semibold tracking-wide text-ink-500 uppercase">{c}</h2>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {products
                  .filter((p) => p.category === c)
                  .map((p) => {
                    const qty = cart.lines.find((l) => l.productId === p.id)?.quantity ?? 0;
                    const max = Math.min(p.available, orders.maxQuantityPerLine);
                    return (
                      <Card key={p.id} className={cx('flex flex-col overflow-hidden', qty > 0 && 'ring-2 ring-brand')}>
                        <div className="relative grid h-36 place-items-center bg-gradient-to-br from-ink-50 to-ink-100">
                          {p.imagePath ? (
                            <img src={p.imagePath} alt={p.name} className="h-full w-full object-contain p-3" loading="lazy" />
                          ) : (
                            <div className="flex flex-col items-center text-ink-400">
                              <Cylinder className="size-12" strokeWidth={1.2} />
                              <span className="mt-1 text-2xl font-semibold text-ink-700">{Number(p.cylinderSizeKg)} kg</span>
                            </div>
                          )}
                          {!p.inStock && (
                            <Badge tone="red" className="absolute top-2 left-2">
                              {t('shop.outOfStock')}
                            </Badge>
                          )}
                          {p.inStock && p.available <= 10 && (
                            <Badge tone="amber" className="absolute top-2 left-2">
                              {t('shop.onlyLeft', { n: p.available })}
                            </Badge>
                          )}
                        </div>
                        <div className="flex flex-1 flex-col p-4">
                          <h3 className="font-semibold">{p.name}</h3>
                          {p.description && <p className="mt-1 line-clamp-2 text-xs text-ink-500">{p.description}</p>}
                          <p className="mt-2 flex items-center gap-1 text-xs text-ink-500">
                            <Weight className="size-3.5" /> {t('shop.deliveredWeight', { weight: formatWeight(p.deliveryWeightKg) })}
                          </p>
                          <div className="mt-auto flex items-end justify-between gap-2 pt-4">
                            <p className="tabular text-lg font-semibold">{formatMoney(p.unitPrice)}</p>
                            {qty === 0 ? (
                              <Button size="sm" icon={Plus} disabled={!p.inStock} onClick={() => cart.set(p.id, 1)}>
                                {t('shop.add')}
                              </Button>
                            ) : (
                              <QtyStepper value={qty} max={max} onChange={(v) => cart.set(p.id, v)} size="sm" />
                            )}
                          </div>
                        </div>
                      </Card>
                    );
                  })}
              </div>
            </section>
          ))
        )}
      </div>

      <aside className="lg:sticky lg:top-20 lg:self-start">
        <Card>
          <div className="border-b border-ink-100 px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <ShoppingCart className="size-4" /> {t('shop.yourOrder')}
            </h2>
          </div>
          {!lines.length ? (
            <p className="px-4 py-8 text-center text-sm text-ink-500">{t('shop.emptyCart')}</p>
          ) : (
            <div className="p-4">
              <ul className="space-y-2.5 text-sm">
                {lines.map(({ line, p }) => (
                  <li key={line.productId} className="flex justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block truncate">{p!.name}</span>
                      <span className="tabular text-xs text-ink-500">
                        {line.quantity} × {formatMoney(p!.unitPrice)}
                      </span>
                    </span>
                    <span className="tabular font-medium">{formatMoney(Number(p!.unitPrice) * line.quantity)}</span>
                  </li>
                ))}
              </ul>
              <dl className="mt-4 space-y-1.5 border-t border-ink-100 pt-3 text-sm">
                <div className="flex justify-between text-ink-600">
                  <dt>{t('orders.totalCylinders')}</dt>
                  <dd className="tabular">{totals!.totalQuantity}</dd>
                </div>
                <div className="flex justify-between text-ink-600">
                  <dt>{t('orders.totalWeight')}</dt>
                  <dd className="tabular">{formatWeight(totals!.totalWeightKg)}</dd>
                </div>
                <div className="flex justify-between text-ink-600">
                  <dt>{t('orders.subtotal')}</dt>
                  <dd className="tabular">{formatMoney(totals!.subtotal)}</dd>
                </div>
                <div className="flex justify-between text-xs text-ink-500">
                  <dt>{t('orders.deliveryFee')}</dt>
                  <dd>{deliveryFees.mode === 'NONE' ? t('checkout.free') : deliveryFees.mode === 'FLAT' ? formatMoney(totals!.deliveryFee) : t('shop.feeAtCheckout')}</dd>
                </div>
              </dl>
              <Button className="mt-4 w-full" size="lg" variant="accent" onClick={() => nav('/app/checkout')}>
                {t('shop.continueToDelivery')}
              </Button>
              <button className="mt-2 w-full text-center text-xs text-ink-500 hover:text-ink-800" onClick={cart.clear}>
                {t('shop.clear')}
              </button>
            </div>
          )}
        </Card>
        <p className="mt-3 px-1 text-xs text-ink-500">
          {t('shop.questions')} <Link to="/app" className="text-brand hover:underline">{t('shop.contactSupport')}</Link>
        </p>
      </aside>
    </div>
  );
}
