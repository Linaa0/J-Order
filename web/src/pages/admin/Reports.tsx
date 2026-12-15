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

const REPORTS = [
  { type: 'orders', title: 'Orders report', desc: 'Every order with products, weight, amounts and status.' },
  { type: 'deliveries', title: 'Delivery report', desc: 'Trips, trucks, drivers, stops, load and distance.' },
  { type: 'payments', title: 'Payments report', desc: 'Payment records, methods, references and verification.', financial: true },
  { type: 'sales', title: 'Sales report', desc: 'Units, weight and revenue of delivered orders by product.', financial: true },
  { type: 'inventory', title: 'Inventory report', desc: 'Receipts, deliveries, adjustments and current stock.' },
  { type: 'fleet', title: 'Fleet report', desc: 'Trips, load, utilisation, distance and maintenance cost per truck.' },
  { type: 'customers', title: 'Customer report', desc: 'Orders, value and balances per customer.' },
];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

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
      <PageHeader title="Reports & analytics" subtitle="Calculated from recorded orders, payments, deliveries and stock movements." actions={<RangePicker value={range} onChange={setRange} />} />
      {q.isLoading ? <LoadingBlock rows={8} /> : q.error ? <ErrorState error={q.error} /> : (() => {
        const c = q.data.charts;
        return (
          <>
            <div className="grid gap-5 xl:grid-cols-2">
              <Card>
                <CardHeader title="Monthly orders" subtitle="Last 12 months" />
                <div className="p-3">{c.monthly.length ? <BarsChart data={c.monthly} x="month" series={[{ key: 'orders', name: 'Orders', color: CHART.primary }]} /> : <EmptyState title="No data yet" />}</div>
              </Card>
              <Card>
                <CardHeader title={fin ? 'Revenue trend' : 'Daily orders'} subtitle="Order value vs verified payments" />
                <div className="p-3">
                  <TrendChart data={c.daily} series={fin ? [{ key: 'value', name: 'Order value', color: CHART.accent }, { key: 'paid', name: 'Verified payments', color: CHART.green }] : [{ key: 'orders', name: 'Orders', color: CHART.primary }]} money={['value', 'paid']} />
                </div>
              </Card>
              <Card>
                <CardHeader title="Sales by cylinder size" subtitle="Units ordered" />
                <div className="p-3">{c.bySize.length ? <BarsChart data={c.bySize.map((s: any) => ({ ...s, label: `${s.size} kg` }))} x="label" series={[{ key: 'quantity', name: 'Units', color: CHART.primary }, ...(fin ? [{ key: 'revenue', name: 'Revenue', color: CHART.accent }] : [])]} money={['revenue']} /> : <EmptyState title="No sales in this period" />}</div>
              </Card>
              <Card>
                <CardHeader title="Customer ordering pattern" subtitle="Orders by weekday" />
                <div className="p-3"><BarsChart data={c.byWeekday.map((d: any) => ({ day: WEEKDAYS[d.dow - 1], orders: d.orders }))} x="day" series={[{ key: 'orders', name: 'Orders', color: CHART.violet }]} /></div>
              </Card>
              <Card>
                <CardHeader title="Delivery outcomes" />
                <div className="grid gap-4 p-4 sm:grid-cols-2">
                  <DonutChart data={[{ name: 'Delivered', value: c.deliveryPerformance.delivered }, { name: 'Failed', value: c.deliveryPerformance.failed }]} colors={[CHART.green, CHART.red]} height={170} />
                  <div>
                    <p className="mb-2 text-xs font-semibold text-ink-500 uppercase">Failure reasons</p>
                    {c.deliveryPerformance.failureReasons.length ? (
                      <ul className="space-y-1.5 text-sm">{c.deliveryPerformance.failureReasons.map((r: any) => <li key={r.reason} className="flex justify-between"><span>{FAILURE_REASON_LABELS[r.reason as keyof typeof FAILURE_REASON_LABELS] ?? r.reason}</span><b className="tabular">{r.count}</b></li>)}</ul>
                    ) : <p className="text-sm text-ink-500">No failed deliveries.</p>}
                  </div>
                </div>
              </Card>
              {fin && c.paymentStatus && (
                <Card>
                  <CardHeader title="Payment performance" subtitle="Orders placed in the period by payment status" />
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
                <CardHeader title="Truck utilisation" subtitle="Completed trips in the period" />
                <div className="p-3">
                  <BarsChart data={c.truckUtilization.map((t: any) => ({ ...t, label: `${t.code} (${t.capacityKg / 1000} t)`, util: t.avgUtilizationPercent ?? 0 }))} x="label" series={[{ key: 'util', name: 'Avg. load %', color: CHART.primary }, { key: 'trips', name: 'Trips', color: CHART.amber }]} />
                </div>
              </Card>
            </div>
            <Card>
              <CardHeader title="Top customers" subtitle="Ordering activity in the period" />
              <ul className="divide-y divide-ink-100 text-sm">
                {c.topCustomers.length ? c.topCustomers.map((t: any) => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                    <span className="font-medium">{t.name} <span className="text-xs font-normal text-ink-500">· {t.type === 'BUSINESS' ? 'business' : 'individual'}</span></span>
                    <span className="tabular text-ink-600">{t.orders} orders · {fmtNum(t.quantity)} cylinders{fin && ` · ${formatMoney(t.value)}`}</span>
                  </li>
                )) : <li className="px-4 py-6 text-center text-ink-500">No orders in this period.</li>}
              </ul>
            </Card>
          </>
        );
      })()}

      {can('reports.export') && (
        <section>
          <h2 className="mb-3 text-sm font-semibold tracking-wide text-ink-500 uppercase">Export reports</h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {REPORTS.filter((r) => !r.financial || fin).map((r) => (
              <Card key={r.type} className="flex flex-col p-4">
                <p className="font-semibold">{r.title}</p>
                <p className="mt-1 flex-1 text-sm text-ink-500">{r.desc}</p>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="secondary" icon={FileSpreadsheet} loading={busy === `${r.type}-xlsx`} onClick={() => exportReport(r.type, 'xlsx')}>Excel</Button>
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
