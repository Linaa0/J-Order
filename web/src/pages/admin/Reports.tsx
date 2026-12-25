import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ClipboardList, FileSpreadsheet, FileText, Send, Wallet } from 'lucide-react';
import { findWay, formatWeight, PAYMENT_STATUS_LABELS, PROBLEM_CATEGORY_LABELS } from '@jgo/shared';
import { useConfig } from '../../lib/branding';
import { api, download, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtNum, formatMoney } from '../../lib/format';
import { BarsChart, CHART, DonutChart, TrendChart } from '../../components/charts';
import { RangePicker, rangeQuery, type RangeValue } from '../../components/RangePicker';
import { Button, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, PageHeader, Stat, useToast } from '../../components/ui';
import { t, tn, weekdaysMondayFirst } from '../../lib/i18n';

const REPORTS = [
  { type: 'orders', title: t('Orders report'), desc: t('Every order with products, weight, amounts and status.') },
  { type: 'handovers', title: t('Store handovers'), desc: t('Every load handed to a driver: delivery way, driver, orders, weight and trips.') },
  { type: 'problems', title: t('Problems report'), desc: t('Problems customers reported and how Sales resolved them.') },
  { type: 'payments', title: t('Payments report'), desc: t('Payment records, methods, references and verification.'), financial: true },
  { type: 'sales', title: t('Sales report'), desc: t('Units, weight and revenue of received orders by product.'), financial: true },
  { type: 'inventory', title: t('Stock report'), desc: t('Stock received, handed out, adjusted and on hand.') },
  { type: 'customers', title: t('Customer report'), desc: t('Orders, value and balances per customer.') },
];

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
  const { deliveryWays } = useConfig();
  return (
    <div className="space-y-6">
      <PageHeader title={t('Reports')} subtitle={t('Calculated from recorded orders, payments, handovers and stock movements.')} actions={<RangePicker value={range} onChange={setRange} />} />
      {q.isLoading ? <LoadingBlock rows={8} /> : q.error ? <ErrorState error={q.error} /> : (() => {
        const c = q.data.charts;
        const k = q.data.kpis;
        return (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Stat label={t('Orders placed')} value={fmtNum(k.totalOrders)} sub={t('{n} today', { n: fmtNum(k.ordersToday) })} icon={ClipboardList} tone="brand" />
              <Stat label={t('Sent out')} value={fmtNum(k.ordersSent)} sub={t('{weight} in {n} trips', { weight: formatWeight(k.weightSentKg), n: fmtNum(k.trips) })} icon={Send} />
              <Stat label={t('Received')} value={fmtNum(k.received)} sub="confirmed by customers" icon={CheckCircle2} tone="success" />
              <Stat label={t('Problems reported')} value={fmtNum(k.problemsReported)} sub={t('{n} still open', { n: fmtNum(k.openProblems) })} icon={AlertTriangle} tone={k.openProblems ? 'danger' : 'default'} />
              {fin ? (
                <Stat label={t('Payments confirmed')} value={formatMoney(k.paidRevenue)} sub={t('{amount} still to pay', { amount: formatMoney(k.outstanding) })} icon={Wallet} />
              ) : (
                <Stat label={t('Special-case loads')} value={fmtNum(k.specialCases)} sub="sent below the minimum" icon={Send} />
              )}
            </div>
            <div className="grid gap-5 xl:grid-cols-2">
              <Card className="xl:col-span-2">
                <CardHeader title={t('Orders through the flow')} subtitle={t('Placed, handed to drivers and confirmed received, per day')} />
                <div className="p-3">
                  <TrendChart data={c.daily} series={[{ key: 'orders', name: 'Placed', color: CHART.primary }, { key: 'sent', name: 'Sent out', color: CHART.amber }, { key: 'received', name: 'Received', color: CHART.green }]} />
                </div>
              </Card>
              <Card>
                <CardHeader title={t('Loads by delivery way')} subtitle={t('Handovers to drivers in the period')} />
                {c.byDeliveryWay.length ? (
                  <ul className="divide-y divide-ink-100 text-sm">
                    {c.byDeliveryWay.map((w: any) => (
                      <li key={w.way} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                        <span className="font-semibold">{findWay(deliveryWays, w.way)?.label ?? w.way}</span>
                        <span className="tabular text-ink-600">
                          {tn(w.handovers, '{n} load', '{n} loads')} · {tn(w.orders, '{n} order', '{n} orders')} · {formatWeight(w.weightKg)} · {tn(w.trips, '{n} trip', '{n} trips')}
                          {w.specialCases > 0 && <b className="text-amber-700">{' '}· {t('{n} below minimum', { n: w.specialCases })}</b>}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title={t('Nothing handed to drivers in this period')} />
                )}
              </Card>
              <Card>
                <CardHeader title={t('Problems customers reported')} subtitle={t('By type')} />
                {c.problemCategories.length ? (
                  <div className="p-3">
                    <BarsChart data={c.problemCategories.map((p: any) => ({ label: t(PROBLEM_CATEGORY_LABELS[p.category as keyof typeof PROBLEM_CATEGORY_LABELS]) ?? p.category, count: p.count }))} x="label" series={[{ key: 'count', name: 'Reports', color: CHART.red }]} horizontal height={200} />
                  </div>
                ) : (
                  <EmptyState title={t('No problems reported in this period')} />
                )}
              </Card>
              <Card>
                <CardHeader title={t('Monthly orders')} subtitle={t('Last 12 months')} />
                <div className="p-3">{c.monthly.length ? <BarsChart data={c.monthly} x="month" series={[{ key: 'orders', name: 'Orders', color: CHART.primary }]} /> : <EmptyState title={t('No data yet')} />}</div>
              </Card>
              <Card>
                <CardHeader title={fin ? t('Revenue trend') : t('Daily orders')} subtitle={t('Order value vs verified payments')} />
                <div className="p-3">
                  <TrendChart data={c.daily} series={fin ? [{ key: 'value', name: 'Order value', color: CHART.accent }, { key: 'paid', name: 'Verified payments', color: CHART.green }] : [{ key: 'orders', name: 'Orders', color: CHART.primary }]} money={['value', 'paid']} />
                </div>
              </Card>
              <Card>
                <CardHeader title={t('Sales by cylinder size')} subtitle={t('Units ordered')} />
                <div className="p-3">{c.bySize.length ? <BarsChart data={c.bySize.map((s: any) => ({ ...s, label: `${s.size} kg` }))} x="label" series={[{ key: 'quantity', name: 'Units', color: CHART.primary }, ...(fin ? [{ key: 'revenue', name: 'Revenue', color: CHART.accent }] : [])]} money={['revenue']} /> : <EmptyState title={t('No sales in this period')} />}</div>
              </Card>
              <Card>
                <CardHeader title={t('Customer ordering pattern')} subtitle={t('Orders by weekday')} />
                <div className="p-3"><BarsChart data={c.byWeekday.map((d: any) => ({ day: weekdaysMondayFirst()[d.dow - 1], orders: d.orders }))} x="day" series={[{ key: 'orders', name: 'Orders', color: CHART.violet }]} /></div>
              </Card>
              {fin && c.paymentStatus && (
                <Card>
                  <CardHeader title={t('Payment performance')} subtitle={t('Orders placed in the period by payment status')} />
                  <ul className="divide-y divide-ink-100 text-sm">
                    {c.paymentStatus.map((p: any) => (
                      <li key={p.status} className="flex items-center justify-between px-4 py-2.5">
                        <span>{t(PAYMENT_STATUS_LABELS[p.status as keyof typeof PAYMENT_STATUS_LABELS])}</span>
                        <span className="tabular text-ink-600">{tn(p.orders, '{n} order', '{n} orders')} · {formatMoney(p.value)}{p.outstanding > 0 && <> · <b className="text-amber-700">{t('{outstanding} due', { outstanding: formatMoney(p.outstanding) })}</b></>}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
            <Card>
              <CardHeader title={t('Top customers')} subtitle={t('Ordering activity in the period')} />
              <ul className="divide-y divide-ink-100 text-sm">
                {c.topCustomers.length ? c.topCustomers.map((item: any) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                    <span className="font-medium">{item.name} <span className="text-xs font-normal text-ink-500">· {item.type === 'BUSINESS' ? t('Business') : t('Individual')}</span></span>
                    <span className="tabular text-ink-600">{tn(item.orders, '{n} order', '{n} orders')} · {tn(item.quantity, '{n} cylinder', '{n} cylinders')}{fin && ` · ${formatMoney(item.value)}`}</span>
                  </li>
                )) : <li className="px-4 py-6 text-center text-ink-500">{t('No orders in this period.')}</li>}
              </ul>
            </Card>
          </>
        );
      })()}

      {can('reports.export') && (
        <section>
          <h2 className="mb-3 text-base font-semibold text-ink-800">{t('Export reports')}</h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {REPORTS.filter((r) => !r.financial || fin).map((r) => (
              <Card key={r.type} className="flex flex-col p-4">
                <p className="font-semibold">{r.title}</p>
                <p className="mt-1 flex-1 text-sm text-ink-500">{r.desc}</p>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="secondary" icon={FileSpreadsheet} loading={busy === `${r.type}-xlsx`} onClick={() => exportReport(r.type, 'xlsx')}>{t('Excel')}</Button>
                  <Button size="sm" variant="secondary" icon={FileText} loading={busy === `${r.type}-pdf`} onClick={() => exportReport(r.type, 'pdf')}>{t('PDF')}</Button>
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
