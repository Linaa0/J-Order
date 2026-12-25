import { useQuery } from '@tanstack/react-query';
import { Minus, Plus } from 'lucide-react';
import { formatMoney } from '@jgo/shared';
import { api } from '../lib/api';
import { useCart } from '../lib/cart';
import { useConfig } from '../lib/branding';
import { Cylinder } from './Cylinder';
import { cx } from './ui';
import { t } from '../lib/i18n';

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

/** The public product list with live availability; prices always come from the server. */
export function useCatalogue() {
  return useQuery({ queryKey: ['catalogue'], queryFn: () => api.get<{ products: CatalogueProduct[] }>('/public/catalogue'), staleTime: 30_000 });
}

export function QtyStepper({ value, max, onChange, size = 'md' }: { value: number; max: number; onChange: (v: number) => void; size?: 'sm' | 'md' }) {
  const h = size === 'sm' ? 'h-9' : 'h-11';
  const w = size === 'sm' ? 'w-9' : 'w-11';
  return (
    <div className={cx('inline-flex items-center rounded-full bg-brand/8 p-0.5', h)}>
      <button type="button" aria-label={t('Remove one')} className={cx('grid place-items-center rounded-full text-brand transition hover:bg-white disabled:opacity-40', w, 'h-full')} disabled={value <= 0} onClick={() => onChange(value - 1)}>
        <Minus className="size-4" strokeWidth={2.5} />
      </button>
      <input
        aria-label={t('Quantity')}
        inputMode="numeric"
        className="tabular w-9 bg-transparent text-center text-[15px] font-bold text-brand focus:outline-none"
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/\D/g, '') || 0);
          onChange(Math.min(max, n));
        }}
      />
      <button type="button" aria-label={t('Add one')} className={cx('grid place-items-center rounded-full bg-brand text-white transition hover:bg-brand-ink disabled:opacity-40', w, 'h-full')} disabled={value >= max} onClick={() => onChange(value + 1)}>
        <Plus className="size-4" strokeWidth={2.5} />
      </button>
    </div>
  );
}

/** One product with its cylinder drawing, price and add / quantity control. */
export function ProductCard({ p }: { p: CatalogueProduct }) {
  const cart = useCart();
  const { orders } = useConfig();
  const qty = cart.lines.find((l) => l.productId === p.id)?.quantity ?? 0;
  const max = Math.min(p.available, orders.maxQuantityPerLine);
  const kg = Number(p.cylinderSizeKg);
  return (
    <article className={cx('group relative flex flex-col rounded-2xl border bg-white transition-colors', qty > 0 ? 'border-brand shadow-[0_0_0_1px_var(--brand)]' : 'border-ink-200 hover:border-ink-300')}>
      <div className="relative flex h-48 items-end justify-center overflow-hidden rounded-t-2xl bg-[linear-gradient(180deg,#eaf5fc_0%,#eaf5fc_84%,#d7ebf8_84%)] pt-3">
        {p.imagePath ? <img src={p.imagePath} alt={p.name} className="h-full w-full object-contain p-3" loading="lazy" /> : <Cylinder kg={kg} className="h-[11.5rem] w-auto" />}
        {!p.inStock ? (
          <span className="absolute top-3 left-3 rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-red-700">{t('Out of stock')}</span>
        ) : p.available <= 10 ? (
          <span className="absolute top-3 left-3 rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-amber-700">{t('Only {available} left', { available: p.available })}</span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h3 className="text-[17px] font-bold tracking-tight text-ink-900">{p.name}</h3>
        {p.description && <p className="mt-1 text-sm leading-snug text-ink-500">{p.description}</p>}
        <div className="mt-auto flex items-center justify-between gap-3 pt-4">
          <p className="tabular text-lg font-extrabold tracking-tight text-ink-900">{formatMoney(p.unitPrice)}</p>
          {qty === 0 ? (
            <button
              type="button"
              disabled={!p.inStock}
              onClick={() => cart.set(p.id, 1)}
              className="focus-ring inline-flex h-10 items-center gap-1.5 rounded-full bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-ink disabled:cursor-not-allowed disabled:bg-ink-300"
            >
              <Plus className="size-4" strokeWidth={2.5} />{' '}{t('Add')}</button>
          ) : (
            <QtyStepper value={qty} max={max} onChange={(v) => cart.set(p.id, v)} size="sm" />
          )}
        </div>
      </div>
    </article>
  );
}
