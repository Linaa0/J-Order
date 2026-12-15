import { useState } from 'react';
import { useNavigate } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Route } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtDate, fmtKg } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { DeliveryStatusBadge } from '../../components/status';
import { Badge, Card, PageHeader, ProgressBar, Tabs } from '../../components/ui';
import { t } from '../../i18n';

const TABS = {
  open: 'AWAITING_DRIVER,SCHEDULED,IN_PROGRESS',
  done: 'COMPLETED,PARTIALLY_COMPLETED',
  cancelled: 'CANCELLED',
} as const;

export default function Deliveries() {
  const nav = useNavigate();
  const [tab, setTab] = useState<keyof typeof TABS>('open');
  const q = useQuery({ queryKey: ['deliveries', tab], queryFn: () => api.get(`/admin/dispatch/deliveries?status=${TABS[tab]}`), placeholderData: keepPreviousData, refetchInterval: 30_000 });
  return (
    <div>
      <PageHeader title={t('admin.nav.tripsRoutes')} subtitle={t('del.eachTripIsOne')} />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'open', label: t('ao.open') }, { value: 'done', label: t('enum.groupStatus.COMPLETED') }, { value: 'cancelled', label: t('enum.orderStatus.CANCELLED') }]} />
      <Card>
        <DataTable
          rows={q.data?.deliveries}
          loading={q.isFetching}
          error={q.error}
          rowKey={(d: any) => d.id}
          onRowClick={(d: any) => nav(`/admin/deliveries/${d.id}`)}
          empty={{ icon: Route, title: t('del.noTrips'), description: t('del.tripsAreCreatedOn') }}
          columns={[
            { key: 'r', header: t('od.trip'), cell: (d: any) => <div><p className="font-medium">{d.reference}</p><p className="text-xs text-ink-500">{d.groupReference ?? t('del.singleOrder')}</p></div> },
            { key: 'date', header: t('inv.date'), cell: (d: any) => <span className="text-sm">{fmtDate(d.plannedDate)}{d.plannedDeparture && <span className="text-xs text-ink-500"> · {d.plannedDeparture}</span>}</span> },
            { key: 't', header: t('orders.truck'), cell: (d: any) => <span className="text-sm">{d.truck.code} <span className="text-xs text-ink-500">{d.truck.registrationNumber}</span></span> },
            { key: 'dr', header: t('enum.role.DRIVER'), cell: (d: any) => d.driver?.name ?? <Badge tone="amber">{t('del.unassigned')}</Badge> },
            { key: 'l', header: t('del.load'), align: 'right', cell: (d: any) => <span>{fmtKg(d.totalWeightKg)} <span className="text-xs text-ink-500">({d.utilizationPercent}%)</span></span> },
            { key: 'km', header: t('del.distance'), align: 'right', cell: (d: any) => <span className="text-xs">{d.routeDistanceKm ? `${Number(d.routeDistanceKm).toLocaleString()} km` : '—'}<br /><span className="text-ink-400">{d.routeSource === 'ROAD' ? 'road' : 'straight-line'}</span></span> },
            { key: 'p', header: t('auth.progress'), cell: (d: any) => <div className="w-32"><ProgressBar value={d.stops.length ? (d.completedStops / d.stops.length) * 100 : 0} tone="green" /><p className="mt-1 text-xs text-ink-500">{d.completedStops}/{d.stops.length} stops</p></div> },
            { key: 's', header: t('ordersList.status'), cell: (d: any) => <div className="space-y-1"><DeliveryStatusBadge status={d.status} />{d.delayedReason && <p className="text-[11px] text-red-700">{d.delayedReason}</p>}</div> },
          ]}
        />
      </Card>
    </div>
  );
}
