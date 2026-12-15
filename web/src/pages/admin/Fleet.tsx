import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Truck, Wrench, X } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate, fmtKg } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { DeliveryStatusBadge } from '../../components/status';
import { Badge, Button, Card, CardHeader, DL, EmptyState, ErrorState, Field, IconButton, Input, LoadingBlock, Modal, PageHeader, ProgressBar, Select, Textarea, useToast } from '../../components/ui';
import { t } from '../../i18n';

function TruckForm({ truck, onClose }: { truck: any | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useQuery({ queryKey: ['admin-settings'], queryFn: () => api.get('/admin/settings'), retry: false });
  const caps = useQuery({ queryKey: ['dispatch-board'], queryFn: () => api.get('/admin/dispatch/board'), enabled: false });
  const capacities: { label: string; capacityKg: number }[] = settings.data?.settings.truckCapacities ?? caps.data?.settings?.truckCapacities ?? [
    { label: '2 tonnes', capacityKg: 2000 },
    { label: '3.5 tonnes', capacityKg: 3500 },
    { label: '4.5 tonnes', capacityKg: 4500 },
  ];
  const drivers = useQuery({ queryKey: ['drivers'], queryFn: () => api.get('/admin/fleet/drivers') });
  const [f, setF] = useState({ code: truck?.code ?? '', registrationNumber: truck?.registrationNumber ?? '', capacityKg: String(truck?.capacityKg ?? capacities[0].capacityKg), make: truck?.make ?? '', model: truck?.model ?? '', year: truck?.year ? String(truck.year) : '', defaultDriverId: truck?.defaultDriverId ? String(truck.defaultDriverId) : '', notes: truck?.notes ?? '' });
  const m = useMutation({
    mutationFn: () => {
      const body = { ...f, capacityKg: Number(f.capacityKg), year: f.year ? Number(f.year) : null, defaultDriverId: f.defaultDriverId ? Number(f.defaultDriverId) : null, make: f.make || null, model: f.model || null, notes: f.notes || null };
      return truck ? api.put(`/admin/fleet/trucks/${truck.id}`, body) : api.post('/admin/fleet/trucks', body);
    },
    onSuccess: () => {
      toast.success(t('fleet.truckSaved'));
      qc.invalidateQueries({ queryKey: ['trucks'] });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title={truck ? t('common.editName', { name: truck.code }) : t('fleet.registerTruck')} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('inv.save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('fleet.truckId')} required hint={t('fleet.eGTrk05')}><Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label={t('fleet.registrationNumber')} required hint={t('fleet.eGRad123')}><Input value={f.registrationNumber} onChange={(e) => setF({ ...f, registrationNumber: e.target.value })} /></Field>
        <Field label={t('fleet.capacityCategory')} required className="sm:col-span-2" hint={t('fleet.configuredInSettingsFleet')}>
          <Select value={f.capacityKg} onChange={(e) => setF({ ...f, capacityKg: e.target.value })}>
            {capacities.map((c) => <option key={c.capacityKg} value={c.capacityKg}>{c.label} ({c.capacityKg.toLocaleString()} kg)</option>)}
          </Select>
        </Field>
        <Field label={t('fleet.make')}><Input value={f.make} onChange={(e) => setF({ ...f, make: e.target.value })} /></Field>
        <Field label={t('fleet.model')}><Input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></Field>
        <Field label={t('fleet.year')}><Input inputMode="numeric" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label={t('fleet.defaultDriver')}>
          <Select value={f.defaultDriverId} onChange={(e) => setF({ ...f, defaultDriverId: e.target.value })}>
            <option value="">{t('drv.none')}</option>
            {drivers.data?.drivers.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </Field>
        <Field label={t('driver.notes')} className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function MaintenanceForm({ truck, onClose }: { truck: any; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ maintenanceType: t('fleet.service'), description: '', startDate: new Date().toISOString().slice(0, 10), endDate: '', cost: '', status: 'IN_PROGRESS' });
  const m = useMutation({
    mutationFn: () => api.post(`/admin/fleet/trucks/${truck.id}/maintenance`, { ...f, description: f.description || null, endDate: f.endDate || null, cost: f.cost || null }),
    onSuccess: () => {
      toast.success(t('fleet.maintenanceRecorded'));
      qc.invalidateQueries({ predicate: (x) => ['trucks', 'truck'].includes(String(x.queryKey[0])) });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title={`Record maintenance · ${truck.code}`} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('inv.save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('od.type')} required><Input value={f.maintenanceType} onChange={(e) => setF({ ...f, maintenanceType: e.target.value })} /></Field>
        <Field label={t('ordersList.status')}>
          <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="SCHEDULED">{t('enum.orderStatus.ASSIGNED')}</option>
            <option value="IN_PROGRESS">{t('fleet.inProgressTruckUnavailable')}</option>
            <option value="COMPLETED">{t('enum.groupStatus.COMPLETED')}</option>
          </Select>
        </Field>
        <Field label={t('fleet.startDate')}><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
        <Field label={t('fleet.endDate')}><Input type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
        <Field label={t('fleet.costRwf')}><Input inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
        <Field label={t('prod.description')} className="sm:col-span-2"><Textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function TruckPanel({ id, onClose, onEdit }: { id: number; onClose: () => void; onEdit: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const [maint, setMaint] = useState(false);
  const q = useQuery({ queryKey: ['truck', id], queryFn: () => api.get(`/admin/fleet/trucks/${id}`) });
  const status = useMutation({
    mutationFn: (body: any) => api.post(`/admin/fleet/trucks/${id}/status`, body),
    onSuccess: () => { toast.success(t('fleet.statusUpdated')); qc.invalidateQueries({ predicate: (x) => ['trucks', 'truck'].includes(String(x.queryKey[0])) }); },
    onError: toast.error,
  });
  const complete = useMutation({
    mutationFn: (mid: number) => api.post(`/admin/fleet/maintenance/${mid}/complete`, { endDate: new Date().toISOString().slice(0, 10) }),
    onSuccess: () => { toast.success(t('fleet.maintenanceCompleted')); qc.invalidateQueries({ predicate: (x) => ['trucks', 'truck'].includes(String(x.queryKey[0])) }); },
    onError: toast.error,
  });
  if (q.isLoading) return <Card className="p-4"><LoadingBlock /></Card>;
  if (q.error) return <Card><ErrorState error={q.error} /></Card>;
  const { truck: t, maintenance, deliveries } = q.data;
  return (
    <Card>
      <CardHeader title={`${t.code} · ${t.registrationNumber}`} subtitle={`${(t.capacityKg / 1000).toLocaleString()} t · ${[t.make, t.model, t.year].filter(Boolean).join(' ')}`} actions={<><IconButton icon={Pencil} label={t('common.edit')} onClick={onEdit} /><IconButton icon={X} label={t('common.close')} onClick={onClose} /></>} />
      {can('fleet.manage') && (
        <div className="flex flex-wrap gap-2 border-b border-ink-100 p-3">
          <Select aria-label={t('fleet.operationalStatus')} className="w-40" value={t.operationalStatus} onChange={(e) => status.mutate({ operationalStatus: e.target.value })}>
            <option value="ACTIVE">{t('ordersList.active')}</option>
            <option value="INACTIVE">{t('fleet.inactive')}</option>
            <option value="RETIRED">{t('fleet.retired')}</option>
          </Select>
          <Select aria-label={t('fleet.maintenanceStatus')} className="w-44" value={t.maintenanceStatus} onChange={(e) => status.mutate({ maintenanceStatus: e.target.value })}>
            <option value="OK">{t('fleet.maintenanceOk')}</option>
            <option value="DUE">{t('fleet.maintenanceDue')}</option>
            <option value="IN_MAINTENANCE">{t('fleet.inMaintenance')}</option>
          </Select>
          <Button size="sm" variant="secondary" icon={Wrench} onClick={() => setMaint(true)}>{t('fleet.recordMaintenance')}</Button>
        </div>
      )}
      <div className="p-4">
        <p className="mb-2 text-xs font-semibold tracking-wide text-ink-500 uppercase">{t('fleet.maintenance')}</p>
        {maintenance.length ? (
          <ul className="space-y-2 text-sm">
            {maintenance.map((m: any) => (
              <li key={m.id} className="flex items-start justify-between gap-2">
                <span>
                  <span className="font-medium">{m.maintenanceType}</span> <Badge tone={m.status === 'COMPLETED' ? 'green' : m.status === 'IN_PROGRESS' ? 'amber' : 'blue'}>{m.status.replace('_', ' ').toLowerCase()}</Badge>
                  <span className="block text-xs text-ink-500">{fmtDate(m.startDate)}{m.endDate && ` → ${fmtDate(m.endDate)}`}{m.cost && ` · RWF ${Number(m.cost).toLocaleString()}`}{m.recordedBy && ` · ${m.recordedBy}`}</span>
                  {m.description && <span className="block text-xs text-ink-600">{m.description}</span>}
                </span>
                {m.status === 'IN_PROGRESS' && can('fleet.manage') && <Button size="xs" variant="secondary" onClick={() => complete.mutate(m.id)}>{t('fleet.complete')}</Button>}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-ink-500">{t('fleet.noMaintenanceRecorded')}</p>}
        <p className="mt-5 mb-2 text-xs font-semibold tracking-wide text-ink-500 uppercase">{t('fleet.deliveryHistory')}</p>
        {deliveries.length ? (
          <ul className="divide-y divide-ink-100 text-sm">
            {deliveries.slice(0, 20).map((d: any) => (
              <li key={d.id} className="flex items-center justify-between gap-2 py-2">
                <span><span className="font-medium">{d.reference}</span><span className="block text-xs text-ink-500">{fmtDate(d.plannedDate)} · {d.driver ?? 'no driver'} · {fmtKg(d.totalWeightKg)} ({d.utilizationPercent}%)</span></span>
                <DeliveryStatusBadge status={d.status} />
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-ink-500">{t('drv.noTripsYet')}</p>}
      </div>
      {maint && <MaintenanceForm truck={t} onClose={() => setMaint(false)} />}
    </Card>
  );
}

export default function Fleet() {
  const { can } = useAuth();
  const [edit, setEdit] = useState<any | null | 'new'>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const q = useQuery({ queryKey: ['trucks'], queryFn: () => api.get('/admin/fleet/trucks'), refetchInterval: 60_000 });
  const trucks = q.data?.trucks ?? [];
  useEffect(() => { if (!focus && trucks.length) setFocus(null); }, [trucks.length]); // eslint-disable-line
  const stateBadge = (t: any) =>
    t.operationalStatus !== 'ACTIVE' ? <Badge tone="gray">{t.operationalStatus.toLowerCase()}</Badge>
    : t.maintenanceStatus === 'IN_MAINTENANCE' ? <Badge tone="amber">{t('fleet.inMaintenance')}</Badge>
    : t.openTripStatus === 'IN_PROGRESS' ? <Badge tone="teal">{t('fleet.onTrip')}</Badge>
    : t.openTrip ? <Badge tone="blue">{t('fleet.booked')}</Badge>
    : <Badge tone="green">{t('inv.available')}</Badge>;
  return (
    <div>
      <PageHeader title={t('admin.nav.fleet')} subtitle={t('fleet.trucksCapacityCategoriesAvailabi')} actions={can('fleet.manage') && <Button icon={Plus} onClick={() => setEdit('new')}>{t('fleet.registerTruck')}</Button>} />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[2000, 3500, 4500].map((cap) => {
          const list = trucks.filter((t: any) => t.capacityKg === cap);
          return (
            <Card key={cap} className="p-4">
              <p className="text-xs text-ink-500">{(cap / 1000).toLocaleString()}-tonne trucks</p>
              <p className="tabular mt-1 text-xl font-semibold">{list.filter((t: any) => t.available).length}<span className="text-sm font-normal text-ink-500"> / {list.length} available</span></p>
            </Card>
          );
        })}
        <Card className="p-4">
          <p className="text-xs text-ink-500">{t('fleet.inMaintenance')}</p>
          <p className="tabular mt-1 text-xl font-semibold">{trucks.filter((t: any) => t.maintenanceStatus === 'IN_MAINTENANCE').length}</p>
        </Card>
      </div>
      <div className={focus ? 'grid gap-5 xl:grid-cols-[1fr_440px]' : ''}>
        <Card>
          {q.isLoading ? <LoadingBlock /> : q.error ? <ErrorState error={q.error} /> : !trucks.length ? (
            <EmptyState icon={Truck} title={t('fleet.noTrucksRegistered')} action={can('fleet.manage') && <Button icon={Plus} onClick={() => setEdit('new')}>{t('fleet.registerTruck')}</Button>} />
          ) : (
            <DataTable
              rows={trucks}
              rowKey={(t: any) => t.id}
              onRowClick={(t: any) => setFocus(t.id)}
              selectedKeys={focus ? new Set([focus]) : undefined}
              columns={[
                { key: 'c', header: t('orders.truck'), cell: (t: any) => <div><p className="font-medium">{t.code}</p><p className="text-xs text-ink-500">{t.registrationNumber}</p></div> },
                { key: 'cap', header: t('fleet.capacity'), align: 'right', cell: (t: any) => `${(t.capacityKg / 1000).toLocaleString()} t` },
                { key: 'm', header: t('fleet.makeModel'), cell: (t: any) => <span className="text-xs">{[t.make, t.model].filter(Boolean).join(' ') || '—'}</span> },
                { key: 'd', header: t('fleet.defaultDriver'), cell: (t: any) => <span className="text-sm">{t.defaultDriverName ?? '—'}</span> },
                { key: 's', header: t('drv.availability'), cell: stateBadge },
                { key: 'trip', header: t('fleet.currentTrip'), cell: (t: any) => <span className="text-xs">{t.openTrip ?? '—'}</span> },
                { key: 'u', header: t('fleet.avgUtilisation'), cell: (t: any) => <div className="w-32"><ProgressBar value={t.avgUtilizationPercent ?? 0} /><p className="mt-1 text-xs text-ink-500">{t.avgUtilizationPercent === null ? t('fleet.noTripsYet') : `${t.avgUtilizationPercent}% over ${t.completedTrips} trips`}</p></div> },
              ]}
            />
          )}
        </Card>
        {focus && <TruckPanel key={focus} id={focus} onClose={() => setFocus(null)} onEdit={() => setEdit(trucks.find((t: any) => t.id === focus))} />}
      </div>
      {edit && <TruckForm truck={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

export { DL };
