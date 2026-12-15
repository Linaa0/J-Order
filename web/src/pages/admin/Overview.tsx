import { useState } from 'react';
import { useNavigate } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  Cog,
  Gauge,
  Layers,
  PackageCheck,
  Scale,
  Truck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { api, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { SetupChecklist } from '../../components/SetupChecklist';
import { fmtNum, formatMoney } from '../../lib/format';
import { BarsChart, CHART, DonutChart, TrendChart } from '../../components/charts';
import { RangePicker, rangeQuery, type RangeValue, PRESET_LABELS } from '../../components/RangePicker';
import { Card, CardHeader, EmptyState, ErrorState, LoadingBlock, PageHeader, ProgressBar, Stat } from '../../components/ui';
import { t } from '../../i18n';
const tr = t;

export default function Overview() {
  const nav = useNavigate();
  const { user, can } = useAuth();
  const [range, setRange] = useState<RangeValue>({ preset: 'last_30_days' });
  const q = useQuery({ queryKey: ['overview', range], queryFn: () => api.get(`/admin/reports/overview${qs(rangeQuery(range))}`), placeholderData: keepPreviousData, refetchInterval: 60_000 });
  if (q.isLoading) return <LoadingBlock rows={10} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { kpis: k, charts: c, financial } = q.data;
  const perf = c.deliveryPerformance;
  const successRate = perf.delivered + perf.failed ? Math.round((perf.delivered / (perf.delivered + perf.failed)) * 1000) / 10 : null;
  const onTimeRate = perf.withWindow ? Math.round((perf.onTime / perf.withWindow) * 1000) / 10 : null;
  const noData = k.totalOrders === 0 && k.completedDeliveries === 0;

  return (
    <div className="space-y-6">
      {can('settings.manage') && <SetupChecklist />}
      <PageHeader
        title={t(new Date().getHours() < 12 ? 'ov.morning' : new Date().getHours() < 17 ? 'ov.afternoon' : 'ov.evening', { name: user?.fullName.split(' ')[0] ?? '' })}
        subtitle={t('ov.subtitle', { range: PRESET_LABELS[range.preset], from: q.data.range.from, to: q.data.range.to })}
        actions={<RangePicker value={range} onChange={setRange} />}
      />

      <section aria-label={t('ov.pipeline')} className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label={t('ov.ordersPeriod')} value={fmtNum(k.totalOrders)} sub={t('ov.today', { n: k.ordersToday })} icon={ClipboardList} tone="brand" onClick={() => nav('/admin/orders')} />
        <Stat label={t('ov.awaitingReview')} value={k.pendingOrders} icon={Clock3} tone={k.pendingOrders ? 'warning' : 'default'} onClick={() => nav('/admin/orders?status=PENDING,UNDER_REVIEW')} />
        <Stat label={t('od.approve')} value={k.approvedOrders} icon={ClipboardCheck} onClick={() => nav('/admin/orders?status=APPROVED')} />
        <Stat label={t('ov.processingReady')} value={k.processingOrders} icon={Cog} onClick={() => nav('/admin/orders?status=PROCESSING,READY_FOR_DISPATCH')} />
        <Stat label={t('dashboard.delivered')} value={k.completedDeliveries} sub={t('ov.inDeliveryNow', { n: k.inDelivery })} icon={CheckCircle2} tone="success" />
        <Stat label={t('ov.failedDeliveries')} value={k.failedDeliveries} sub={t('ov.cancelledRejected', { c: k.cancelledOrders, r: k.rejectedOrders })} icon={XCircle} tone={k.failedDeliveries ? 'danger' : 'default'} />
      </section>

      <section aria-label={t('ov.volume')} className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label={t('ov.cylindersDelivered')} value={fmtNum(k.quantitySold)} icon={PackageCheck} />
        <Stat label={t('ov.weightDelivered')} value={`${fmtNum(k.weightDeliveredKg)} kg`} icon={Scale} />
        <Stat label={t('ov.singleVsGrouped')} value={`${k.singleOrders} / ${k.groupedOrders}`} icon={Layers} />
        {financial ? (
          <>
            <Stat label={t('ov.orderValue')} value={formatMoney(k.orderValue)} icon={Wallet} tone="brand" />
            <Stat label={t('ov.paymentsVerified')} value={formatMoney(k.paidRevenue)} sub={t('ov.awaitingVerification', { n: k.paymentsAwaitingVerification })} icon={Wallet} tone="success" onClick={() => nav('/admin/payments?status=PENDING_VERIFICATION')} />
            <Stat label={t('ov.outstanding')} value={formatMoney(k.outstanding)} icon={AlertTriangle} tone={Number(k.outstanding) > 0 ? 'warning' : 'default'} onClick={() => nav('/admin/payments?tab=outstanding')} />
          </>
        ) : (
          <>
            <Stat label={t('ov.trucksAvailable')} value={`${k.trucksAvailable} / ${k.trucksTotal}`} icon={Truck} />
            <Stat label={t('ov.trucksOnTrips')} value={k.trucksActive} icon={Truck} />
            <Stat label={t('ov.avgLoad')} value={k.truckUtilizationPercent === null ? '—' : `${k.truckUtilizationPercent}%`} icon={Gauge} />
          </>
        )}
      </section>

      {noData && (
        <Card>
          <EmptyState title={t('ov.noActivity')} description={t('ov.noActivityBody')} />
        </Card>
      )}

      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title={t('ov.perDay')} subtitle={t('ov.perDaySub')} />
          <div className="p-3">
            <TrendChart
              data={c.daily}
              series={[
                { key: 'orders', name: t('admin.nav.orders'), color: CHART.primary },
                ...(financial ? [{ key: 'value', name: t('ov.orderValue'), color: CHART.accent, axis: 'right' as const }, { key: 'paid', name: t('ov.paymentsVerified'), color: CHART.green, axis: 'right' as const }] : []),
              ]}
              money={['value', 'paid']}
            />
          </div>
        </Card>
        <Card>
          <CardHeader title={t('ov.singleVsGrouped')} />
          <div className="p-3">
            <DonutChart data={c.singleVsGrouped} colors={[CHART.axis, CHART.violet]} />
          </div>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card>
          <CardHeader title={t('ov.deliveryPerformance')} />
          <div className="space-y-4 p-4">
            <div>
              <div className="mb-1 flex justify-between text-sm">
                <span className="text-ink-600">{t('ov.successRate')}</span>
                <span className="tabular font-semibold">{successRate === null ? '—' : `${successRate}%`}</span>
              </div>
              <ProgressBar value={successRate ?? 0} tone="green" />
              <p className="mt-1 text-xs text-ink-500">
                {t('ov.deliveredFailed', { d: perf.delivered, f: perf.failed })}
              </p>
            </div>
            <div>
              <div className="mb-1 flex justify-between text-sm">
                <span className="text-ink-600">{t('ov.onTime')}</span>
                <span className="tabular font-semibold">{onTimeRate === null ? '—' : `${onTimeRate}%`}</span>
              </div>
              <ProgressBar value={onTimeRate ?? 0} tone="brand" />
              <p className="mt-1 text-xs text-ink-500">{t('ov.onTimeBasis', { n: perf.withWindow })}</p>
            </div>
            <div className="h-40">
              <BarsChart data={c.daily.slice(-14)} x="day" series={[{ key: 'delivered', name: t('dashboard.delivered'), color: CHART.green }, { key: 'failed', name: t('ao.qFailed'), color: CHART.red }]} height={160} stacked />
            </div>
          </div>
        </Card>
        <Card>
          <CardHeader title={t('ov.demand')} subtitle={t('ov.demandSub')} />
          <div className="p-3">
            {c.productDemand.length ? (
              <BarsChart data={c.productDemand} x="name" horizontal series={[{ key: 'quantity', name: t('ov.units'), color: CHART.primary }]} height={Math.max(180, c.productDemand.length * 40)} />
            ) : (
              <EmptyState title={t('ov.noDemand')} />
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title={t('ov.truckUtil')} subtitle={t('ov.truckUtilSub')} />
          <ul className="divide-y divide-ink-100">
            {c.truckUtilization.map((t: any) => (
              <li key={t.id} className="px-4 py-2.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">
                    {t.code} <span className="font-normal text-ink-500">· {t.registration} · {fmtNum(t.capacityKg / 1000, 1)} t</span>
                  </span>
                  <span className="tabular text-xs text-ink-600">{tr('ov.trips', { n: t.trips })}</span>
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <ProgressBar value={t.avgUtilizationPercent ?? 0} tone={(t.avgUtilizationPercent ?? 0) > 90 ? 'amber' : 'brand'} />
                  <span className="tabular w-12 text-right text-xs text-ink-600">{t.avgUtilizationPercent === null ? '—' : `${t.avgUtilizationPercent}%`}</span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {financial && c.paymentsByMethod?.length > 0 && (
        <div className="grid gap-5 xl:grid-cols-2">
          <Card>
            <CardHeader title={t('ov.paymentsByMethod')} />
            <div className="p-3">
              <BarsChart data={c.paymentsByMethod} x="method" series={[{ key: 'amount', name: t('orders.amount'), color: CHART.green }]} money={['amount']} />
            </div>
          </Card>
          <Card>
            <CardHeader title={t('ov.topCustomers')} subtitle={t('ov.topCustomersSub')} />
            <ul className="divide-y divide-ink-100">
              {c.topCustomers.slice(0, 6).map((cu: any) => (
                <li key={cu.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <button className="truncate text-left font-medium hover:text-brand" onClick={() => nav(`/admin/customers/${cu.id}`)}>
                    {cu.name}
                  </button>
                  <span className="tabular shrink-0 text-ink-600">
                    {t('ao.countOrders', { n: cu.orders })} · {formatMoney(cu.value)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      {!financial && <p className="text-xs text-ink-500"><Ban className="mr-1 inline size-3" />{t('ov.financialHidden')}</p>}
    </div>
  );
}
