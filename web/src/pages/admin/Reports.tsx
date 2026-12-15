import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { FAILURE_REASON_LABELS, PAYMENT_STATUS_LABELS } from '@jgo/shared';
import { api, download, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtNum, formatMoney } from '../../lib/format';
import { BarsChart, CHART, DonutChart, TrendChart } from '../../components/charts';
import { RangePicker, rangeQuery, type RangeValue } from '../../components/RangePicker';
import { Button, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, PageHeader, useToast } from '../../components/ui';
import { t } from '../../i18n';

const REPORTS = [
  { type: 'orders', get title() { return t('rep.ordersReport'); }, get desc() { return t('rep.everyOrderWithProducts'); } },
  { type: 'deliveries', get title() { return t('rep.deliveryReport'); }, get desc() { return t('rep.tripsTrucksDriversStops'); } },
  { type: 'payments', get title() { return t('rep.paymentsReport'); }, get desc() { return t('rep.paymentRecordsMethodsReferences'); }, financial: true },
  { type: 'sales', get title() { return t('rep.salesReport'); }, get desc() { return t('rep.unitsWeightAndRevenue'); }, financial: true },
  { type: 'inventory', get title() { return t('rep.inventoryReport'); }, get desc() { return t('rep.receiptsDeliveriesAdjustmentsAnd'); } },
  { type: 'fleet', get title() { return t('rep.fleetReport'); }, get desc() { return t('rep.tripsLoadUtilisationDistance'); } },
  { type: 'customers', get title() { return t('rep.customerReport'); }, get desc() { return t('rep.ordersValueAndBalances'); } },
];
const WEEKDAYS = () => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => t(`days.${d}`));

export default function Reports() {
  const { can } = useAuth();
  const toast = useToast();
  const [range, setRange] = useState<RangeValue>({ preset: 'this_month' });
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['overview', range], queryFn: () => api.get(`/admin/reports/overview${qs(rangeQuery(range))}`), placeholderData: keepPreviousData });
  const exportReport = async (type: string, format: 'xlsx' | 'pdf') => {
    setBusy(`${type}-${format}`);
    try {
      await download(`/admin/reports/export/${type}${qs({ ...rangeQuery(range), format })}`, `${type}.${format}`);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  const fin = can('reports.financial');
  return (
    <div className="space-y-6">
      <PageHeader title={t('admin.nav.reports')} subtitle={t('rep.calculatedFromRecordedOrders')} actions={<RangePicker value={range} onChange={setRange} />} />
      {q.isLoading ? <LoadingBlock rows={8} /> : q.error ? <ErrorState error={q.error} /> : (() => {
        const c = q.data.charts;
        return (
          <>
            <div className="grid gap-5 xl:grid-cols-2">
              <Card>
                <CardHeader title={t('rep.monthlyOrders')} subtitle={t('rep.last12Months')} />
                <div className="p-3">{c.monthly.length ? <BarsChart data={c.monthly} x="month" series={[{ key: 'orders', name: t('admin.nav.orders'), color: CHART.primary }]} /> : <EmptyState title={t('rep.noDataYet')} />}</div>
              </Card>
              <Card>
                <CardHeader title={fin ? t('rep.revenueTrend') : t('rep.dailyOrders')} subtitle={t('rep.orderValueVsVerified')} />
                <div className="p-3">
                  <TrendChart data={c.daily} series={fin ? [{ key: 'value', name: t('ov.orderValue'), color: CHART.accent }, { key: 'paid', name: t('rep.verifiedPayments'), color: CHART.green }] : [{ key: 'orders', name: t('admin.nav.orders'), color: CHART.primary }]} money={['value', 'paid']} />
                </div>
              </Card>
              <Card>
                <CardHeader title={t('rep.salesByCylinderSize')} subtitle={t('rep.unitsOrdered')} />
                <div className="p-3">{c.bySize.length ? <BarsChart data={c.bySize.map((s: any) => ({ ...s, label: `${s.size} kg` }))} x="label" series={[{ key: 'quantity', name: t('ov.units'), color: CHART.primary }, ...(fin ? [{ key: 'revenue', name: t('rep.revenue'), color: CHART.accent }] : [])]} money={['revenue']} /> : <EmptyState title={t('rep.noSalesInThis')} />}</div>
              </Card>
              <Card>
                <CardHeader title={t('rep.customerOrderingPattern')} subtitle={t('rep.ordersByWeekday')} />
                <div className="p-3"><BarsChart data={c.byWeekday.map((d: any) => ({ day: WEEKDAYS()[d.dow - 1], orders: d.orders }))} x="day" series={[{ key: 'orders', name: t('admin.nav.orders'), color: CHART.violet }]} /></div>
              </Card>
              <Card>
                <CardHeader title={t('rep.deliveryOutcomes')} />
                <div className="grid gap-4 p-4 sm:grid-cols-2">
                  <DonutChart data={[{ name: t('enum.orderStatus.DELIVERED'), value: c.deliveryPerformance.delivered }, { name: t('enum.stopStatus.FAILED'), value: c.deliveryPerformance.failed }]} colors={[CHART.green, CHART.red]} height={170} />
                  <div>
                    <p className="mb-2 text-xs font-semibold text-ink-500 uppercase">{t('rep.failureReasons')}</p>
                    {c.deliveryPerformance.failureReasons.length ? (
                      <ul className="space-y-1.5 text-sm">{c.deliveryPerformance.failureReasons.map((r: any) => <li key={r.reason} className="flex justify-between"><span>{FAILURE_REASON_LABELS[r.reason as keyof typeof FAILURE_REASON_LABELS] ?? r.reason}</span><b className="tabular">{r.count}</b></li>)}</ul>
                    ) : <p className="text-sm text-ink-500">{t('rep.noFailedDeliveries')}</p>}
                  </div>
                </div>
              </Card>
              {fin && c.paymentStatus && (
                <Card>
                  <CardHeader title={t('rep.paymentPerformance')} subtitle={t('rep.ordersPlacedInThe')} />
                  <ul className="divide-y divide-ink-100 text-sm">
                    {c.paymentStatus.map((p: any) => (
                      <li key={p.status} className="flex items-center justify-between px-4 py-2.5">
                        <span>{PAYMENT_STATUS_LABELS[p.status as keyof typeof PAYMENT_STATUS_LABELS]}</span>
                        <span className="tabular text-ink-600">{p.orders} orders · {formatMoney(p.value)}{p.outstanding > 0 && <> · <b className="text-amber-700">{formatMoney(p.outstanding)} due</b></>}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              <Card className="xl:col-span-2">
                <CardHeader title={t('rep.truckUtilisation')} subtitle={t('rep.completedTripsInThe')} />
                <div className="p-3">
                  <BarsChart data={c.truckUtilization.map((t: any) => ({ ...t, label: `${t.code} (${t.capacityKg / 1000} t)`, util: t.avgUtilizationPercent ?? 0 }))} x="label" series={[{ key: 'util', name: t('rep.avgLoad'), color: CHART.primary }, { key: 'trips', name: t('deld.trips'), color: CHART.amber }]} />
                </div>
              </Card>
            </div>
            <Card>
              <CardHeader title={t('ov.topCustomers')} subtitle={t('rep.orderingActivityInThe')} />
              <ul className="divide-y divide-ink-100 text-sm">
                {c.topCustomers.length ? c.topCustomers.map((t: any) => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                    <span className="font-medium">{t.name} <span className="text-xs font-normal text-ink-500">· {t.type === 'BUSINESS' ? 'business' : 'individual'}</span></span>
                    <span className="tabular text-ink-600">{t.orders} orders · {fmtNum(t.quantity)} cylinders{fin && ` · ${formatMoney(t.value)}`}</span>
                  </li>
                )) : <li className="px-4 py-6 text-center text-ink-500">{t('rep.noOrdersInThis')}</li>}
              </ul>
            </Card>
          </>
        );
      })()}

      {can('reports.export') && (
        <section>
          <h2 className="mb-3 text-sm font-semibold tracking-wide text-ink-500 uppercase">{t('rep.exportReports')}</h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {REPORTS.filter((r) => !r.financial || fin).map((r) => (
              <Card key={r.type} className="flex flex-col p-4">
                <p className="font-semibold">{r.title}</p>
                <p className="mt-1 flex-1 text-sm text-ink-500">{r.desc}</p>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="secondary" icon={FileSpreadsheet} loading={busy === `${r.type}-xlsx`} onClick={() => exportReport(r.type, 'xlsx')}>{t('rep.excel')}</Button>
                  <Button size="sm" variant="secondary" icon={FileText} loading={busy === `${r.type}-pdf`} onClick={() => exportReport(r.type, 'pdf')}>PDF</Button>
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
