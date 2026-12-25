import { Link, useNavigate } from 'react-router';
import { Cylinder as CylinderIcon, Phone, ShoppingBag, Trash2 } from 'lucide-react';
import { calculateOrderTotals, formatMoney, formatWeight } from '@jgo/shared';
import { useCart } from '../../lib/cart';
import { useConfig } from '../../lib/branding';
import { Cylinder } from '../../components/Cylinder';
import { ProductCard, QtyStepper, useCatalogue } from '../../components/ProductCard';
import { EmptyState, ErrorState, LoadingBlock } from '../../components/ui';
import { t } from '../../lib/i18n';

export { QtyStepper, useCatalogue };
export type { CatalogueProduct } from '../../components/ProductCard';

export default function Shop() {
  const q = useCatalogue();
  const cart = useCart();
  const nav = useNavigate();
  const { orders, deliveryFees, company } = useConfig();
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
    <div className="grid gap-8 lg:grid-cols-[1fr_340px]">
      <div>
        <h1 className="text-[28px] font-extrabold tracking-[-0.03em] text-ink-900">{t('Order gas')}</h1>
        <p className="mt-1 text-ink-600">{t('Add the cylinders you need. Prices include the gas; delivery details come next.')}</p>
        {q.isLoading ? (
          <div className="mt-6">
            <LoadingBlock />
          </div>
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !products.length ? (
          <EmptyState icon={CylinderIcon} title={t('No products available right now')} description={company.phone ? t('Call or WhatsApp {phone} to order.', { phone: company.phone }) : t('Please check back soon.')} />
        ) : (
          categories.map((c) => (
            <section key={c} className="mt-8">
              <h2 className="text-lg font-bold text-ink-800">{c}</h2>
              <div className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {products
                  .filter((p) => p.category === c)
                  .map((p) => (
                    <ProductCard key={p.id} p={p} />
                  ))}
              </div>
            </section>
          ))
        )}
      </div>

      <aside className="lg:sticky lg:top-24 lg:self-start">
        <div className="rounded-2xl border border-ink-200 bg-white">
          <h2 className="flex items-center gap-2 border-b border-ink-100 px-5 py-4 text-[15px] font-bold">
            <ShoppingBag className="size-4 text-brand" />{' '}{t('Your order')}</h2>
          {!lines.length ? (
            <div className="flex flex-col items-center px-5 py-8 text-center">
              <Cylinder kg={12} className="h-20 w-auto opacity-30" label={false} />
              <p className="mt-3 text-sm text-ink-500">{t('Add cylinders to start your order.')}</p>
            </div>
          ) : (
            <div className="p-5">
              <ul className="space-y-3">
                {lines.map(({ line, p }) => (
                  <li key={line.productId} className="flex items-center gap-3">
                    <Cylinder kg={Number(p!.cylinderSizeKg)} className="h-11 w-8 shrink-0" label={false} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{p!.name}</p>
                      <p className="tabular text-xs text-ink-500">{formatMoney(Number(p!.unitPrice) * line.quantity)}</p>
                    </div>
                    <QtyStepper value={line.quantity} max={Math.min(p!.available, orders.maxQuantityPerLine)} onChange={(v) => cart.set(p!.id, v)} size="sm" />
                  </li>
                ))}
              </ul>
              <dl className="mt-5 space-y-1.5 border-t border-ink-100 pt-4 text-sm">
                <div className="flex justify-between text-ink-600">
                  <dt>{t('Cylinders')}</dt>
                  <dd className="tabular">{totals!.totalQuantity}</dd>
                </div>
                <div className="flex justify-between text-ink-600">
                  <dt>{t('Delivery weight')}</dt>
                  <dd className="tabular">{formatWeight(totals!.totalWeightKg)}</dd>
                </div>
                <div className="flex justify-between text-ink-600">
                  <dt>{t('Delivery fee')}</dt>
                  <dd>{deliveryFees.mode === 'NONE' ? t('Free') : deliveryFees.mode === 'FLAT' ? formatMoney(totals!.deliveryFee) : t('At checkout')}</dd>
                </div>
                <div className="flex justify-between pt-1 text-base font-bold text-ink-900">
                  <dt>{t('Subtotal')}</dt>
                  <dd className="tabular">{formatMoney(totals!.subtotal)}</dd>
                </div>
              </dl>
              <button onClick={() => nav('/app/checkout')} className="focus-ring mt-5 flex h-12 w-full items-center justify-center rounded-full bg-accent text-[15px] font-semibold text-white transition hover:brightness-95">{t('Continue to delivery')}</button>
              <button className="mt-3 flex w-full items-center justify-center gap-1.5 text-xs text-ink-500 hover:text-ink-800" onClick={cart.clear}>
                <Trash2 className="size-3.5" />{' '}{t('Clear order')}</button>
            </div>
          )}
        </div>
        {company.phone && (
          <p className="mt-4 flex items-center gap-2 px-1 text-sm text-ink-600">
            <Phone className="size-4 text-brand" />{' '}{t('Not sure which size?')}{' '}
            <a href={`tel:+${company.phone.replace(/\D/g, '')}`} className="font-semibold text-brand hover:underline">{t('Call us')}</a>
          </p>
        )}
        <Link to="/app/orders" className="mt-2 block px-1 text-sm text-ink-500 hover:text-ink-800">{t('See your past orders')}</Link>
      </aside>
    </div>
  );
}
