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
        title={`Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}, ${user?.fullName.split(' ')[0] ?? ''}`}
        subtitle={`Operations overview · ${PRESET_LABELS[range.preset]} (${q.data.range.from} → ${q.data.range.to}). All figures come from recorded transactions.`}
        actions={<RangePicker value={range} onChange={setRange} />}
      />

      <section aria-label="Order pipeline" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Orders (period)" value={fmtNum(k.totalOrders)} sub={`${k.ordersToday} today`} icon={ClipboardList} tone="brand" onClick={() => nav('/admin/orders')} />
        <Stat label="Awaiting review" value={k.pendingOrders} icon={Clock3} tone={k.pendingOrders ? 'warning' : 'default'} onClick={() => nav('/admin/orders?status=PENDING,UNDER_REVIEW')} />
        <Stat label="Approved" value={k.approvedOrders} icon={ClipboardCheck} onClick={() => nav('/admin/orders?status=APPROVED')} />
        <Stat label="Processing / ready" value={k.processingOrders} icon={Cog} onClick={() => nav('/admin/orders?status=PROCESSING,READY_FOR_DISPATCH')} />
        <Stat label="Delivered" value={k.completedDeliveries} sub={`${k.inDelivery} in delivery now`} icon={CheckCircle2} tone="success" />
        <Stat label="Failed deliveries" value={k.failedDeliveries} sub={`${k.cancelledOrders} cancelled · ${k.rejectedOrders} rejected`} icon={XCircle} tone={k.failedDeliveries ? 'danger' : 'default'} />
      </section>

      <section aria-label="Volume, money and fleet" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Cylinders delivered" value={fmtNum(k.quantitySold)} icon={PackageCheck} />
        <Stat label="Weight delivered" value={`${fmtNum(k.weightDeliveredKg)} kg`} icon={Scale} />
        <Stat label="Single vs grouped" value={`${k.singleOrders} / ${k.groupedOrders}`} icon={Layers} />
        {financial ? (
          <>
            <Stat label="Order value" value={formatMoney(k.orderValue)} icon={Wallet} tone="brand" />
            <Stat label="Payments verified" value={formatMoney(k.paidRevenue)} sub={`${k.paymentsAwaitingVerification} awaiting verification`} icon={Wallet} tone="success" onClick={() => nav('/admin/payments?status=PENDING_VERIFICATION')} />
            <Stat label="Outstanding balances" value={formatMoney(k.outstanding)} icon={AlertTriangle} tone={Number(k.outstanding) > 0 ? 'warning' : 'default'} onClick={() => nav('/admin/payments?tab=outstanding')} />
          </>
        ) : (
          <>
            <Stat label="Trucks available" value={`${k.trucksAvailable} / ${k.trucksTotal}`} icon={Truck} />
            <Stat label="Trucks on trips" value={k.trucksActive} icon={Truck} />
            <Stat label="Avg. truck load" value={k.truckUtilizationPercent === null ? '—' : `${k.truckUtilizationPercent}%`} icon={Gauge} />
          </>
        )}
      </section>

      {noData && (
        <Card>
          <EmptyState title="No activity in this period" description="Charts fill in automatically as orders are placed and delivered. Try a wider date range." />
        </Card>
      )}

      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Orders and value per day" subtitle="Order value excludes cancelled and rejected orders" />
          <div className="p-3">
            <TrendChart
              data={c.daily}
              series={[
                { key: 'orders', name: 'Orders', color: CHART.primary },
                ...(financial ? [{ key: 'value', name: 'Order value', color: CHART.accent, axis: 'right' as const }, { key: 'paid', name: 'Verified payments', color: CHART.green, axis: 'right' as const }] : []),
              ]}
              money={['value', 'paid']}
            />
          </div>
        </Card>
        <Card>
          <CardHeader title="Single vs grouped orders" />
          <div className="p-3">
            <DonutChart data={c.singleVsGrouped} colors={[CHART.axis, CHART.violet]} />
          </div>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card>
          <CardHeader title="Delivery performance" />
          <div className="space-y-4 p-4">
            <div>
              <div className="mb-1 flex justify-between text-sm">
                <span className="text-ink-600">Success rate</span>
                <span className="tabular font-semibold">{successRate === null ? '—' : `${successRate}%`}</span>
              </div>
              <ProgressBar value={successRate ?? 0} tone="green" />
              <p className="mt-1 text-xs text-ink-500">
                {perf.delivered} delivered · {perf.failed} failed
              </p>
            </div>
            <div>
              <div className="mb-1 flex justify-between text-sm">
                <span className="text-ink-600">Within customer's window</span>
                <span className="tabular font-semibold">{onTimeRate === null ? '—' : `${onTimeRate}%`}</span>
              </div>
              <ProgressBar value={onTimeRate ?? 0} tone="brand" />
              <p className="mt-1 text-xs text-ink-500">Based on {perf.withWindow} deliveries with a requested time window</p>
            </div>
            <div className="h-40">
              <BarsChart data={c.daily.slice(-14)} x="day" series={[{ key: 'delivered', name: 'Delivered', color: CHART.green }, { key: 'failed', name: 'Failed', color: CHART.red }]} height={160} stacked />
            </div>
          </div>
        </Card>
        <Card>
          <CardHeader title="Demand by product" subtitle="Units ordered in the period" />
          <div className="p-3">
            {c.productDemand.length ? (
              <BarsChart data={c.productDemand} x="name" horizontal series={[{ key: 'quantity', name: 'Units', color: CHART.primary }]} height={Math.max(180, c.productDemand.length * 40)} />
            ) : (
              <EmptyState title="No product demand yet" />
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="Truck utilisation" subtitle="Average load of completed trips" />
          <ul className="divide-y divide-ink-100">
            {c.truckUtilization.map((t: any) => (
              <li key={t.id} className="px-4 py-2.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">
                    {t.code} <span className="font-normal text-ink-500">· {t.registration} · {fmtNum(t.capacityKg / 1000, 1)} t</span>
                  </span>
                  <span className="tabular text-xs text-ink-600">{t.trips} trips</span>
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
            <CardHeader title="Verified payments by method" />
            <div className="p-3">
              <BarsChart data={c.paymentsByMethod} x="method" series={[{ key: 'amount', name: 'Amount', color: CHART.green }]} money={['amount']} />
            </div>
          </Card>
          <Card>
            <CardHeader title="Top customers" subtitle="By number of orders in the period" />
            <ul className="divide-y divide-ink-100">
              {c.topCustomers.slice(0, 6).map((cu: any) => (
                <li key={cu.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <button className="truncate text-left font-medium hover:text-brand" onClick={() => nav(`/admin/customers/${cu.id}`)}>
                    {cu.name}
                  </button>
                  <span className="tabular shrink-0 text-ink-600">
                    {cu.orders} orders · {formatMoney(cu.value)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      {!financial && <p className="text-xs text-ink-500"><Ban className="mr-1 inline size-3" />Financial figures are hidden for your role.</p>}
    </div>
  );
}
