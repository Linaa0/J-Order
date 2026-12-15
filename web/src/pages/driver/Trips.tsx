import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, Route, Truck } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtDate, fmtKg, kigaliToday } from '../../lib/format';
import { DeliveryStatusBadge } from '../../components/status';
import { Card, EmptyState, ErrorState, LoadingBlock, ProgressBar } from '../../components/ui';
import { t as tr } from '../../i18n';

const CACHE = 'jgo.driver.trips';

export default function DriverTrips() {
  const q = useQuery({
    queryKey: ['driver-trips'],
    queryFn: async () => {
      const r = await api.get('/driver/trips');
      try {
        localStorage.setItem(CACHE, JSON.stringify(r));
      } catch {
        /* ignore */
      }
      return r;
    },
    initialData: () => {
      try {
        return JSON.parse(localStorage.getItem(CACHE) ?? 'null') ?? undefined;
      } catch {
        return undefined;
      }
    },
    initialDataUpdatedAt: 0,
    refetchInterval: 60_000,
  });
  if (q.isLoading) return <LoadingBlock />;
  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const trips = q.data?.trips ?? [];
  const today = kigaliToday();
  const active = trips.filter((t: any) => ['SCHEDULED', 'IN_PROGRESS', 'AWAITING_DRIVER'].includes(t.status));
  const past = trips.filter((t: any) => !['SCHEDULED', 'IN_PROGRESS', 'AWAITING_DRIVER'].includes(t.status)).slice(0, 15);

  const TripCard = ({ t }: { t: any }) => (
    <Link to={`/driver/trips/${t.id}`} className="block">
      <Card className="p-4 transition active:scale-[0.99]">
        <div className="flex items-center gap-2">
          <span className="text-base font-semibold">{t.reference}</span>
          <DeliveryStatusBadge status={t.status} />
          <ChevronRight className="ml-auto size-5 text-ink-300" />
        </div>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-600">
          <CalendarDays className="size-4" />
          {t.plannedDate === today ? tr('checkout.today') : fmtDate(t.plannedDate)}
          {t.plannedDeparture && ` · ${tr('driver.depart', { time: t.plannedDeparture })}`}
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-600">
          <Truck className="size-4" /> {t.truck.registrationNumber} · {fmtKg(t.totalWeightKg)} · {tr('driver.cylinders', { n: t.totalQuantity })}
        </p>
        <div className="mt-3 flex items-center gap-2">
          <ProgressBar value={t.stopCount ? (t.completedStops / t.stopCount) * 100 : 0} tone="green" />
          <span className="tabular shrink-0 text-xs text-ink-600">{tr('driver.stopsProgress', { done: t.completedStops, total: t.stopCount })}</span>
        </div>
      </Card>
    </Link>
  );

  return (
    <div className="space-y-6">
      <section>
        <h1 className="mb-3 text-lg font-semibold">{tr('driver.myTrips')}</h1>
        {active.length ? <div className="space-y-3">{active.map((t: any) => <TripCard key={t.id} t={t} />)}</div> : <Card><EmptyState icon={Route} title={tr('driver.noTrips')} description={tr('driver.noTripsBody')} /></Card>}
      </section>
      {past.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-semibold text-ink-500 uppercase">{tr('driver.recent')}</h2>
          <div className="space-y-3">{past.map((t: any) => <TripCard key={t.id} t={t} />)}</div>
        </section>
      )}
    </div>
  );
}
