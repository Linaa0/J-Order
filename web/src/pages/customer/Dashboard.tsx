import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CircleAlert, ClipboardList, Download, MapPin, Phone, RotateCcw, ShoppingCart, Truck, Wallet } from 'lucide-react';
import { useCart } from '../../lib/cart';
import { Cylinder } from '../../components/Cylinder';
import { api, download } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useConfig } from '../../lib/branding';
import { fmtDate, fmtDateTime, fmtWindow, formatMoney } from '../../lib/format';
import { OrderStatusBadge, PaymentRecordBadge, PaymentStatusBadge } from '../../components/status';
import { Alert, Button, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, Stat, useToast } from '../../components/ui';
import { OrderProgress } from './OrderProgress';
import { t } from '../../lib/i18n';

export default function CustomerDashboard() {
  const { user } = useAuth();
  const { company, orders: orderCfg } = useConfig();
  const toast = useToast();
  const cart = useCart();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['customer-dashboard'], queryFn: () => api.get('/customer/dashboard') });
  if (q.isLoading) return <LoadingBlock rows={6} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const firstName = user?.fullName.split(' ')[0];
  const last = d.recentOrders[0];
  const orderAgain = () => {
    cart.clear();
    for (const i of last.items as { productId: number; quantity: number }[]) if (i.productId) cart.set(i.productId, i.quantity);
    nav('/app/checkout');
  };
  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-3xl bg-brand text-white">
        <div className="relative z-10 flex flex-col gap-6 px-6 py-8 sm:flex-row sm:items-end sm:justify-between sm:px-8">
          <div>
            <p className="text-sm font-semibold text-sky">{t('Welcome back')}{firstName ? `, ${firstName}` : ''}</p>
            <h1 className="mt-2 text-[30px] leading-tight font-extrabold tracking-[-0.03em]">{t('Running low on gas?')}</h1>
            <p className="mt-1 text-white/75">{t('Order now and choose when we deliver.')}</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link to="/app/shop" className="focus-ring inline-flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-[15px] font-semibold text-white hover:brightness-95">
                <ShoppingCart className="size-4" />{' '}{t('Order gas')}</Link>
              {last && (
                <button onClick={orderAgain} className="focus-ring inline-flex min-h-11 max-w-full items-center gap-2 rounded-full bg-white/10 px-5 py-2 text-left text-[15px] font-semibold text-white ring-1 ring-white/30 hover:bg-white/15">
                  <RotateCcw className="size-4" />{' '}{t('Order again: {items}', { items: last.items.map((i: any) => `${i.quantity} × ${i.name}`).join(', ') })}
                </button>
              )}
            </div>
          </div>
          <div className="hidden h-36 items-end gap-2 sm:flex" aria-hidden>
            <Cylinder kg={6} tone="light" className="h-full w-auto" />
            <Cylinder kg={12} tone="light" className="h-full w-auto" />
          </div>
        </div>
        <div className="h-3 bg-sky" />
      </section>

      {orderCfg.requireVerifiedCustomer && d.customer.verificationStatus !== 'VERIFIED' && (
        <Alert tone="info" title={t('We\'re checking your account')}>{t('Our team confirms new customer details before the first delivery. You can place your order now.')}</Alert>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label={t('Total orders')} value={d.stats.orders} icon={ClipboardList} tone="brand" />
        <Stat label={t('Received')} value={d.stats.delivered} icon={Truck} tone="success" />
        <Stat label={t('Outstanding balance')} value={formatMoney(d.stats.outstanding)} icon={Wallet} tone={Number(d.stats.outstanding) > 0 ? 'warning' : 'default'} />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[repeat(3,minmax(0,1fr))]">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title={t('Current order')} subtitle={d.activeOrder ? d.activeOrder.orderNumber : undefined} icon={Truck} actions={d.activeOrder && <Link to={`/app/orders/${d.activeOrder.id}`} className="text-sm font-medium text-brand hover:underline">{t('Open')}</Link>} />
            {d.activeOrder ? (
              <div className="space-y-4 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <OrderStatusBadge status={d.activeOrder.status} customer />
                  <PaymentStatusBadge status={d.activeOrder.paymentStatus} />
                  <span className="text-sm text-ink-500">
                    {d.activeOrder.preferredDate ? t('Delivery {date} · {window}', { date: fmtDate(d.activeOrder.preferredDate), window: fmtWindow(d.activeOrder.preferredWindowStart, d.activeOrder.preferredWindowEnd) }) : t('Delivery at the earliest available time')}
                  </span>
                </div>
                <OrderProgress status={d.activeOrder.status} />
                <p className="text-sm text-ink-600">{d.activeOrder.items.map((i: any) => `${i.name} × ${i.quantity}`).join(' · ')}</p>
                {d.activeOrder.status === 'ON_THE_WAY' && d.activeOrder.handover && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-50 p-3">
                    <p className="text-sm text-emerald-950">{t('On the way with {driver}', { driver: d.activeOrder.handover.driverName })}
                      <a href={`tel:${d.activeOrder.handover.driverPhone}`} className="ml-2 inline-flex items-center gap-1 font-semibold text-brand">
                        <Phone className="size-3.5" />
                        {d.activeOrder.handover.driverPhone}
                      </a>
                    </p>
                    <Link to={`/app/orders/${d.activeOrder.id}`}>
                      <Button size="sm">{t('I received it')}</Button>
                    </Link>
                  </div>
                )}
                {d.activeOrder.status === 'AWAITING_PAYMENT' && d.activeOrder.paymentStatus === 'UNPAID' && (
                  <Link to={`/app/orders/${d.activeOrder.id}`} className="flex items-center justify-between gap-3 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900"><span>{t('Accepted. Pay {amount} to send it to our store.', { amount: formatMoney(d.activeOrder.outstanding ?? d.activeOrder.total) })}</span><ArrowRight className="size-4" />
                  </Link>
                )}
              </div>
            ) : (
              <EmptyState icon={Truck} title={t('No active orders')} description={t('When you order, you can follow every step of your delivery here.')} action={<Link to="/app/shop"><Button size="sm">{t('Start an order')}</Button></Link>} />
            )}
          </Card>

          <Card>
            <CardHeader title={t('Recent orders')} actions={<Link to="/app/orders" className="text-sm font-medium text-brand hover:underline">{t('View all')}</Link>} />
            {d.recentOrders.length ? (
              <ul className="divide-y divide-ink-100">
                {d.recentOrders.map((o: any) => (
                  <li key={o.id}>
                    <Link to={`/app/orders/${o.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-ink-50">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{o.orderNumber}</p>
                        <p className="truncate text-xs text-ink-500">{fmtDateTime(o.createdAt)} · {o.items.map((i: any) => `${i.name} × ${i.quantity}`).join(', ')}</p>
                      </div>
                      <div className="hidden text-right sm:block">
                        <p className="tabular text-sm font-medium">{formatMoney(o.total)}</p>
                      </div>
                      <OrderStatusBadge status={o.status} customer />
                      <ArrowRight className="size-4 text-ink-300" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title={t('No orders yet')} />
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title={t('Saved locations')} icon={MapPin} actions={<Link to="/app/addresses" className="text-sm font-medium text-brand hover:underline">{t('Manage')}</Link>} />
            {d.addresses.length ? (
              <ul className="divide-y divide-ink-100">
                {d.addresses.map((a: any) => (
                  <li key={a.id} className="px-4 py-3">
                    <p className="text-sm font-medium">
                      {a.label} {a.isDefault && <span className="ml-1 rounded bg-ink-100 px-1.5 py-0.5 text-[10px] text-ink-600">{t('Default')}</span>}
                    </p>
                    <p className="text-xs text-ink-500">{a.addressLine}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={MapPin} title={t('No saved locations')} description={t('Add your home or business location for faster checkout.')} />
            )}
          </Card>

          <Card>
            <CardHeader title={t('Payment history')} icon={Wallet} />
            {d.payments.length ? (
              <ul className="divide-y divide-ink-100">
                {d.payments.map((p: any) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="tabular text-sm font-medium">{formatMoney(p.amount)}</p>
                      <p className="truncate text-xs text-ink-500">{p.orderNumber} · {t(p.method)}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <PaymentRecordBadge status={p.status} />
                      <button aria-label={t('Download receipt')} className="grid size-7 place-items-center rounded text-ink-400 hover:bg-ink-100 hover:text-ink-700" onClick={() => download(`/customer/orders/${p.orderId}/invoice`, `${p.orderNumber}.pdf`).catch(toast.error)}>
                        <Download className="size-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={Wallet} title={t('No payments yet')} />
            )}
          </Card>

          <Card className="p-4">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <CircleAlert className="size-4 text-accent" />{' '}{t('Need help?')}</p>
            <p className="mt-1 text-sm text-ink-600">{t('Contact {name} customer support.', { name: company.name })}</p>
            <div className="mt-3 space-y-1 text-sm">
              {company.phone ? (
                <a href={`tel:${company.phone}`} className="flex items-center gap-2 font-medium text-brand">
                  <Phone className="size-4" /> {company.phone}
                </a>
              ) : (
                <p className="text-xs text-ink-500">{t('Support contact details will appear here once configured by the company.')}</p>
              )}
              {company.email && <p className="text-ink-600">{company.email}</p>}
              {company.supportHours && <p className="text-xs text-ink-500">{company.supportHours}</p>}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
