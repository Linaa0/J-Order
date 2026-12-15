import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CircleAlert, ClipboardList, Download, MapPin, Phone, ShoppingCart, Truck, Wallet } from 'lucide-react';
import { api, download } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useConfig } from '../../lib/branding';
import { fmtDate, fmtDateTime, fmtWindow, formatMoney } from '../../lib/format';
import { OrderStatusBadge, PaymentRecordBadge, PaymentStatusBadge } from '../../components/status';
import { Alert, Button, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, Stat, useToast } from '../../components/ui';
import { OrderProgress } from './OrderProgress';
import { WhatsAppButton } from '../../components/WhatsApp';
import { t } from '../../i18n';

export default function CustomerDashboard() {
  const { user } = useAuth();
  const { company } = useConfig();
  const toast = useToast();
  const q = useQuery({ queryKey: ['customer-dashboard'], queryFn: () => api.get('/customer/dashboard') });
  if (q.isLoading) return <LoadingBlock rows={6} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const firstName = user?.fullName.split(' ')[0];
  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl bg-brand-ink px-6 py-7 text-white sm:px-8">
        <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm text-white/70">{firstName ? t('dashboard.welcomeName', { name: firstName }) : t('dashboard.welcome')}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{d.customer.displayName}</h1>
            <p className="mt-1 text-sm text-white/70">{t('dashboard.heroBody')}</p>
          </div>
          <Link to="/app/shop">
            <Button variant="accent" size="lg" icon={ShoppingCart}>
              {t('dashboard.orderNow')}
            </Button>
          </Link>
        </div>
        <div className="pointer-events-none absolute -right-16 -bottom-24 size-72 rounded-full bg-accent/25 blur-3xl" />
      </section>

      {d.customer.verificationStatus !== 'VERIFIED' && (
        <Alert tone="info" title={t('dashboard.verificationTitle')}>
          {t('dashboard.verificationBody')}
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label={t('dashboard.totalOrders')} value={d.stats.orders} icon={ClipboardList} tone="brand" />
        <Stat label={t('dashboard.delivered')} value={d.stats.delivered} icon={Truck} tone="success" />
        <Stat label={t('dashboard.outstanding')} value={formatMoney(d.stats.outstanding)} icon={Wallet} tone={Number(d.stats.outstanding) > 0 ? 'warning' : 'default'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title={t('dashboard.currentOrder')} subtitle={d.activeOrder ? d.activeOrder.orderNumber : undefined} icon={Truck} actions={d.activeOrder && <Link to={`/app/orders/${d.activeOrder.id}`} className="text-sm font-medium text-brand hover:underline">{t('dashboard.track')}</Link>} />
            {d.activeOrder ? (
              <div className="space-y-4 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <OrderStatusBadge status={d.activeOrder.status} />
                  <PaymentStatusBadge status={d.activeOrder.paymentStatus} />
                  <span className="text-sm text-ink-500">
                    {d.activeOrder.preferredDate ? t('orders.deliveryOn', { date: fmtDate(d.activeOrder.preferredDate), window: fmtWindow(d.activeOrder.preferredWindowStart, d.activeOrder.preferredWindowEnd) }) : t('orders.deliveryEarliest')}
                  </span>
                </div>
                <OrderProgress status={d.activeOrder.status} />
                <p className="text-sm text-ink-600">{d.activeOrder.items.map((i: any) => `${i.name} × ${i.quantity}`).join(' · ')}</p>
              </div>
            ) : (
              <EmptyState icon={Truck} title={t('dashboard.noActive')} description={t('dashboard.noActiveBody')} action={<Link to="/app/shop"><Button size="sm">{t('dashboard.startOrder')}</Button></Link>} />
            )}
          </Card>

          <Card>
            <CardHeader title={t('dashboard.recentOrders')} actions={<Link to="/app/orders" className="text-sm font-medium text-brand hover:underline">{t('common.viewAll')}</Link>} />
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
                      <OrderStatusBadge status={o.status} />
                      <ArrowRight className="size-4 text-ink-300" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title={t('dashboard.noOrdersYet')} />
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title={t('dashboard.savedLocations')} icon={MapPin} actions={<Link to="/app/addresses" className="text-sm font-medium text-brand hover:underline">{t('common.manage')}</Link>} />
            {d.addresses.length ? (
              <ul className="divide-y divide-ink-100">
                {d.addresses.map((a: any) => (
                  <li key={a.id} className="px-4 py-3">
                    <p className="text-sm font-medium">
                      {a.label} {a.isDefault && <span className="ml-1 rounded bg-ink-100 px-1.5 py-0.5 text-[10px] text-ink-600">{t('common.default')}</span>}
                    </p>
                    <p className="text-xs text-ink-500">{a.addressLine}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={MapPin} title={t('dashboard.noLocations')} description={t('dashboard.noLocationsBody')} />
            )}
          </Card>

          <Card>
            <CardHeader title={t('dashboard.paymentHistory')} icon={Wallet} />
            {d.payments.length ? (
              <ul className="divide-y divide-ink-100">
                {d.payments.map((p: any) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="tabular text-sm font-medium">{formatMoney(p.amount)}</p>
                      <p className="truncate text-xs text-ink-500">{p.orderNumber} · {p.method}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <PaymentRecordBadge status={p.status} />
                      <button aria-label={t('orders.downloadReceipt')} className="grid size-7 place-items-center rounded text-ink-400 hover:bg-ink-100 hover:text-ink-700" onClick={() => download(`/customer/orders/${p.orderId}/invoice`, `${p.orderNumber}.pdf`).catch(toast.error)}>
                        <Download className="size-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={Wallet} title={t('dashboard.noPayments')} />
            )}
          </Card>

          <Card className="p-4">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <CircleAlert className="size-4 text-accent" /> {t('dashboard.needHelp')}
            </p>
            <p className="mt-1 text-sm text-ink-600">{t('dashboard.contactSupport', { company: company.name })}</p>
            <div className="mt-3 space-y-1 text-sm">
              {company.whatsapp && <WhatsAppButton phone={company.whatsapp} message={t('whatsapp.helpMessage')} label={t('whatsapp.chatWithUs')} className="mb-2 w-full" />}
              {company.phone ? (
                <a href={`tel:${company.phone}`} className="flex items-center gap-2 font-medium text-brand">
                  <Phone className="size-4" /> {company.phone}
                </a>
              ) : (
                company.whatsapp ? null : <p className="text-xs text-ink-500">{t('dashboard.supportNotConfigured')}</p>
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
