import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router';
import { CalendarClock, Facebook, Instagram, Linkedin, MapPin, MessageCircle, Phone, ShoppingBag, Store, Sprout, Users } from 'lucide-react';
import { calculateOrderTotals, formatMoney } from '@jgo/shared';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { useConfig, Wordmark } from '../lib/branding';
import { Cylinder } from '../components/Cylinder';
import { ProductCard, useCatalogue } from '../components/ProductCard';
import { LoadingBlock } from '../components/ui';
import { t, tn } from '../lib/i18n';
import { LanguagePicker } from '../components/LanguagePicker';

/** "+250 789 994 422" → "250789994422" for wa.me / tel: links. */
export const phoneDigits = (p: string) => p.replace(/\D/g, '');

/** Where "Continue" goes: straight to checkout when signed in, otherwise a short sign-up that returns to checkout. */
export function useCheckoutHref() {
  const { user } = useAuth();
  return user ? '/app/checkout' : '/register?next=/app/checkout';
}

function CartBar() {
  const cart = useCart();
  const q = useCatalogue();
  const { deliveryFees } = useConfig();
  const href = useCheckoutHref();
  const nav = useNavigate();
  const products = q.data?.products ?? [];
  const lines = cart.lines.map((l) => ({ l, p: products.find((p) => p.id === l.productId) })).filter((x) => x.p);
  if (!lines.length) return null;
  const totals = calculateOrderTotals(
    lines.map(({ l, p }) => ({ productId: p!.id, quantity: l.quantity, unitPrice: p!.unitPrice, unitWeightKg: p!.deliveryWeightKg })),
    deliveryFees,
  );
  return (
    <div className="fixed inset-x-0 bottom-0 z-[1000] border-t border-ink-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink-900">
            {tn(totals.totalQuantity, '{n} cylinder', '{n} cylinders')} · <span className="tabular">{formatMoney(totals.subtotal)}</span>
          </p>
          <p className="truncate text-xs text-ink-500">{lines.map(({ l, p }) => `${l.quantity} × ${p!.name}`).join(', ')}</p>
        </div>
        <button onClick={cart.clear} className="hidden text-sm text-ink-500 hover:text-ink-800 sm:block">{t('Clear')}</button>
        <button onClick={() => nav(href)} className="focus-ring inline-flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-[15px] font-semibold text-white transition hover:brightness-95">
          <ShoppingBag className="size-4" />{' '}{t('Continue to delivery')}</button>
      </div>
    </div>
  );
}

export default function Landing() {
  const { company } = useConfig();
  const q = useCatalogue();
  const products = q.data?.products ?? [];
  const categories = [...new Set(products.map((p) => p.category))];
  const lineup = useMemo(() => {
    const sizes = [...new Set(products.map((p) => Number(p.cylinderSizeKg)))].sort((a, b) => a - b);
    return (sizes.length >= 3 ? sizes : [6, 12, 15, 50]).slice(-4);
  }, [products]);
  const digits = phoneDigits(company.phone);
  const wa = digits ? `https://wa.me/${digits}` : null;
  const year = new Date().getFullYear();

  return (
    <div className="min-h-full bg-white">
      {/* Top bar */}
      <header className="sticky top-0 z-[1000] bg-brand text-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4">
          <Link to="/" className="focus-ring rounded">
            <Wordmark light />
          </Link>
          <nav className="hidden items-center gap-5 text-sm font-medium text-white/80 md:flex" aria-label={t('Sections')}>
            <a href="#gas" className="hover:text-white">{t('Order gas')}</a>
            <a href="#how" className="hover:text-white">{t('How it works')}</a>
            <a href="#partner" className="hover:text-white">{t('Partner with us')}</a>
          </nav>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <LanguagePicker tone="dark" compact />
            <Link to="/login" className="focus-ring rounded-full px-3 py-2 text-sm font-semibold text-white/90 hover:text-white">{t('Sign in')}</Link>
            <Link to="/register" className="focus-ring rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand hover:bg-white/90">{t('Create account')}</Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden bg-brand text-white">
        <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] items-end gap-6 px-4 pt-10 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:gap-6 md:pt-14">
          <div className="pb-4 md:pb-16">
            <p className="text-sm font-semibold text-sky">{t('Clean Energy, Live Better')}</p>
            <h1 className="mt-3 text-[40px] leading-[1.02] font-extrabold tracking-[-0.035em] sm:text-[60px]">{t('Cooking gas,')}<br />{t('delivered to your door.')}</h1>
            <p className="mt-5 max-w-md text-[17px] leading-relaxed text-white/80">{t('Order a refill in a minute, choose the day and time that suit you, and follow your gas until it reaches your kitchen.')}</p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a href="#gas" className="focus-ring inline-flex h-12 items-center rounded-full bg-accent px-6 text-[15px] font-semibold text-white transition hover:brightness-95">{t('Order gas now')}</a>
              {wa && (
                <a href={wa} target="_blank" rel="noreferrer" className="focus-ring inline-flex h-12 items-center gap-2 rounded-full px-4 text-[15px] font-semibold text-white ring-1 ring-white/30 hover:bg-white/10">
                  <MessageCircle className="size-4" /> <span className="sm:hidden">{t('WhatsApp us')}</span><span className="hidden sm:inline">{t('WhatsApp {phone}', { phone: company.phone })}</span>
                </a>
              )}
            </div>
          </div>
          {/* Cylinder line-up standing on a sky-blue shelf */}
          <div className="relative flex h-[190px] w-full items-end justify-center sm:h-[300px]" aria-hidden>
            {lineup.map((kg) => (
              <Cylinder key={kg} kg={kg} tone="light" className="-mx-1 h-full max-w-[200px] min-w-0 flex-1" label />
            ))}
          </div>
        </div>
        <div className="h-5 bg-sky" />
      </section>

      {/* Products */}
      <section id="gas" className="scroll-mt-16 bg-ink-50 py-14">
        <div className="mx-auto max-w-6xl px-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-3xl font-extrabold tracking-[-0.03em] text-ink-900">{t('Choose your gas')}</h2>
              <p className="mt-2 max-w-xl text-ink-600">{t('Add the cylinders you need. You\'ll pick the delivery place and time next. Prices include the gas.')}</p>
            </div>
          </div>
          {q.isLoading ? (
            <div className="mt-8">
              <LoadingBlock rows={3} />
            </div>
          ) : !products.length ? (
            <p className="mt-8 rounded-2xl border border-dashed border-ink-300 bg-white p-8 text-center text-ink-600">{company.phone ? t('Our product list is being updated. Call or WhatsApp us on {phone} to order.', { phone: company.phone }) : t('Our product list is being updated. Call or WhatsApp us to order.')}</p>
          ) : (
            categories.map((c) => (
              <div key={c} className="mt-10">
                <h3 className="text-lg font-bold text-ink-800">{c}</h3>
                <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {products
                    .filter((p) => p.category === c)
                    .map((p) => (
                      <ProductCard key={p.id} p={p} />
                    ))}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* How it works — a real sequence, so it is numbered */}
      <section id="how" className="scroll-mt-16 py-16">
        <div className="mx-auto max-w-6xl px-4">
          <h2 className="text-3xl font-extrabold tracking-[-0.03em]">{t('How ordering works')}</h2>
          <ol className="mt-10 grid gap-8 md:grid-cols-3">
            {[
              [ShoppingBag, 'Pick your cylinders', 'Choose the size and how many. Bring your empty cylinder for a refill, or buy a new one.'],
              [MapPin, 'Pin your place and time', 'Drop a pin where we should deliver and choose a day and time window.'],
              [CalendarClock, 'Pay and track', 'Pay by the method you choose and follow each step until the driver hands over your gas.'],
            ].map(([Icon, item, d], i) => {
              const I = Icon as typeof MapPin;
              return (
                <li key={item as string} className="relative border-t-2 border-brand pt-5">
                  <span className="tabular text-sm font-bold text-brand">{t('Step {value}', { value: i + 1 })}</span>
                  <h3 className="mt-2 flex items-center gap-2 text-lg font-bold">
                    <I className="size-5 text-brand" /> {t(item as string)}
                  </h3>
                  <p className="mt-2 text-ink-600">{t(d as string)}</p>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      {/* Other services from the company */}
      <section id="partner" className="scroll-mt-16 bg-brand-ink py-16 text-white">
        <div className="mx-auto max-w-6xl px-4">
          <h2 className="max-w-xl text-3xl font-extrabold tracking-[-0.03em]">{t('Grow with Jibu Gas One')}</h2>
          <p className="mt-3 max-w-xl text-white/75">{t('Besides delivering to homes and businesses, we work with partners who bring clean cooking gas to more neighbourhoods.')}</p>
          <div className="mt-10 grid gap-px overflow-hidden rounded-2xl bg-white/10 md:grid-cols-3">
            {[
              [Users, 'Reseller partnership', 'Sell Jibu Gas One in your shop with steady supply from our depot.', false],
              [Store, 'Franchise model and support', 'Run your own Jibu Gas One outlet with training and support from our team.', false],
              [Sprout, 'LPG Smart Station', 'Refills from just 2–3 kg, close to home, so every household can afford clean cooking.', true],
            ].map(([Icon, item, d, soon]) => {
              const I = Icon as typeof Users;
              return (
                <div key={item as string} className="flex flex-col bg-brand-ink p-6">
                  <I className="size-6 text-sky" />
                  <h3 className="mt-4 flex items-center gap-2 text-lg font-bold">
                    {t(item as string)}
                    {soon && <span className="rounded-full bg-sky/20 px-2 py-0.5 text-xs font-semibold text-sky">{t('Coming soon')}</span>}
                  </h3>
                  <p className="mt-2 flex-1 text-white/70">{t(d as string)}</p>
                  {wa && (
                    <a href={`${wa}?text=${encodeURIComponent(t('Hello Jibu Gas One, I am interested in: {item}', { item: t(item as string) }))}`} target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-white hover:underline">
                      <MessageCircle className="size-4" />{' '}{t('Ask us on WhatsApp')}</a>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-ink-200 bg-white pt-12 pb-28">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 md:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <Wordmark />
            <p className="mt-3 max-w-sm text-sm text-ink-600">{t('A joint venture of Jibu Rwanda and Saisan Co., Ltd. of Japan, bringing clean, safe LP gas to homes and businesses in Rwanda.')}</p>
          </div>
          <div className="space-y-2 text-sm">
            <p className="font-bold text-ink-900">{t('Contact')}</p>
            {company.phone && (
              <a href={`tel:+${digits}`} className="flex items-center gap-2 text-ink-700 hover:text-brand">
                <Phone className="size-4" /> {company.phone}
              </a>
            )}
            {company.address && (
              <p className="flex items-start gap-2 text-ink-700">
                <MapPin className="mt-0.5 size-4 shrink-0" /> {company.address}
              </p>
            )}
            {company.email && <p className="text-ink-700">{company.email}</p>}
          </div>
          <div className="space-y-2 text-sm">
            <p className="font-bold text-ink-900">{t('Follow us')}</p>
            <div className="flex gap-2">
              {[
                [Facebook, 'Facebook', 'https://www.facebook.com/jibu-gas-one'],
                [Instagram, 'Instagram', 'https://www.instagram.com/jibu_gasone/'],
                [Linkedin, 'LinkedIn', 'https://www.linkedin.com/in/jibu-gas-one-71690a380/'],
              ].map(([Icon, label, href]) => {
                const I = Icon as typeof Facebook;
                return (
                  <a key={label as string} href={href as string} target="_blank" rel="noreferrer" aria-label={label as string} className="grid size-9 place-items-center rounded-full bg-ink-100 text-ink-700 hover:bg-brand hover:text-white">
                    <I className="size-4" />
                  </a>
                );
              })}
            </div>
            <Link to="/login" className="block pt-3 text-ink-500 hover:text-ink-800">{t('Staff sign in')}</Link>
          </div>
        </div>
        <p className="mx-auto mt-10 max-w-6xl px-4 text-xs text-ink-400">© {year} {company.name}</p>
      </footer>

      <CartBar />
    </div>
  );
}
