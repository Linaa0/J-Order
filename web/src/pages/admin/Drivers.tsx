import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, UserCog, X } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate, fmtDateTime, kigaliToday } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { DeliveryStatusBadge } from '../../components/status';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, IconButton, Input, LoadingBlock, Modal, PageHeader, Select, Textarea, useToast } from '../../components/ui';

function DriverForm({ driver, onClose }: { driver: any | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const trucks = useQuery({ queryKey: ['trucks'], queryFn: () => api.get('/admin/fleet/trucks') });
  const [f, setF] = useState({
    fullName: driver?.name ?? '',
    email: driver?.email ?? '',
    phone: driver?.phone ?? '',
    licenseNumber: driver?.licenseNumber ?? '',
    licenseExpiry: driver?.licenseExpiry ?? '',
    defaultTruckId: driver?.defaultTruckId ? String(driver.defaultTruckId) : '',
    status: driver?.status ?? 'AVAILABLE',
    notes: driver?.notes ?? '',
    password: '',
  });
  const m = useMutation({
    mutationFn: () => {
      const body: any = { ...f, licenseExpiry: f.licenseExpiry || null, defaultTruckId: f.defaultTruckId ? Number(f.defaultTruckId) : null, notes: f.notes || null };
      if (driver) delete body.password;
      return driver ? api.put(`/admin/fleet/drivers/${driver.id}`, body) : api.post('/admin/fleet/drivers', body);
    },
    onSuccess: () => {
      toast.success('Driver saved');
      qc.invalidateQueries({ queryKey: ['drivers'] });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title={driver ? `Edit ${driver.name}` : 'Add driver'} size="lg" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Full name" required><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
        <Field label="Phone" required><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Sign-in e-mail" required><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        {!driver && <Field label="Temporary password" required hint="The driver must change it at first sign-in"><Input type="text" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>}
        <Field label="Licence number" required><Input value={f.licenseNumber} onChange={(e) => setF({ ...f, licenseNumber: e.target.value })} /></Field>
        <Field label="Licence expiry"><Input type="date" value={f.licenseExpiry} onChange={(e) => setF({ ...f, licenseExpiry: e.target.value })} /></Field>
        <Field label="Default truck">
          <Select value={f.defaultTruckId} onChange={(e) => setF({ ...f, defaultTruckId: e.target.value })}>
            <option value="">None</option>
            {trucks.data?.trucks.map((t: any) => <option key={t.id} value={t.id}>{t.code} · {t.registrationNumber}</option>)}
          </Select>
        </Field>
        <Field label="Availability">
          <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="AVAILABLE">Available</option>
            <option value="OFF_DUTY">Off duty</option>
            <option value="SUSPENDED">Suspended</option>
          </Select>
        </Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function DriverPanel({ id, onClose, onEdit }: { id: number; onClose: () => void; onEdit: () => void }) {
  const q = useQuery({ queryKey: ['driver', id], queryFn: () => api.get(`/admin/fleet/drivers/${id}`) });
  if (q.isLoading) return <Card className="p-4"><LoadingBlock /></Card>;
  if (q.error) return <Card><ErrorState error={q.error} /></Card>;
  const { driver: d, deliveries } = q.data;
  return (
    <Card>
      <CardHeader title={d.name} subtitle={`${d.phone} · ${d.email}`} actions={<><IconButton icon={Pencil} label="Edit" onClick={onEdit} /><IconButton icon={X} label="Close" onClick={onClose} /></>} />
      <div className="p-4">
        <p className="text-sm">Licence <b>{d.licenseNumber}</b>{d.licenseExpiry && ` · expires ${fmtDate(d.licenseExpiry)}`}</p>
        {d.licenseExpiry && d.licenseExpiry < kigaliToday() && <Alert tone="error" className="mt-2">Licence expired — the driver cannot be assigned.</Alert>}
        <p className="mt-4 mb-2 text-xs font-semibold tracking-wide text-ink-500 uppercase">Trip history</p>
        {deliveries.length ? (
          <ul className="divide-y divide-ink-100 text-sm">
            {deliveries.map((x: any) => (
              <li key={x.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  <Link to={`/admin/deliveries/${x.id}`} className="font-medium hover:text-brand">{x.reference}</Link>
                  <span className="block text-xs text-ink-500">{fmtDate(x.plannedDate)} · {x.truck} · {x.delivered} delivered, {x.failed} failed{x.completedAt && ` · done ${fmtDateTime(x.completedAt)}`}</span>
                </span>
                <DeliveryStatusBadge status={x.status} />
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-ink-500">No trips yet.</p>}
      </div>
    </Card>
  );
}

export default function Drivers() {
  const { can } = useAuth();
  const [edit, setEdit] = useState<any | null | 'new'>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const q = useQuery({ queryKey: ['drivers'], queryFn: () => api.get('/admin/fleet/drivers'), refetchInterval: 60_000 });
  const list = q.data?.drivers ?? [];
  const today = kigaliToday();
  return (
    <div>
      <PageHeader title="Drivers" subtitle="Driver profiles, availability, active trips and performance." actions={can('drivers.manage') && <Button icon={Plus} onClick={() => setEdit('new')}>Add driver</Button>} />
      <div className={focus ? 'grid gap-5 xl:grid-cols-[1fr_420px]' : ''}>
        <Card>
          {q.isLoading ? <LoadingBlock /> : q.error ? <ErrorState error={q.error} /> : !list.length ? (
            <EmptyState icon={UserCog} title="No drivers yet" action={can('drivers.manage') && <Button icon={Plus} onClick={() => setEdit('new')}>Add driver</Button>} />
          ) : (
            <DataTable
              rows={list}
              rowKey={(d: any) => d.id}
              onRowClick={(d: any) => setFocus(d.id)}
              selectedKeys={focus ? new Set([focus]) : undefined}
              columns={[
                { key: 'n', header: 'Driver', cell: (d: any) => <div><p className="font-medium">{d.name}</p><p className="text-xs text-ink-500">{d.phone}</p></div> },
                { key: 'l', header: 'Licence', cell: (d: any) => <div className="text-xs"><p>{d.licenseNumber}</p><p className={d.licenseExpiry && d.licenseExpiry < today ? 'text-red-600' : 'text-ink-500'}>{d.licenseExpiry ? `exp. ${fmtDate(d.licenseExpiry)}` : 'no expiry set'}</p></div> },
                { key: 't', header: 'Vehicle', cell: (d: any) => <span className="text-sm">{d.defaultTruckCode ?? '—'}</span> },
                { key: 's', header: 'Availability', cell: (d: any) => d.accountStatus !== 'ACTIVE' ? <Badge tone="red">Account suspended</Badge> : <Badge tone={d.status === 'AVAILABLE' ? 'green' : d.status === 'OFF_DUTY' ? 'gray' : 'red'}>{d.status.replace('_', ' ').toLowerCase()}</Badge> },
                { key: 'a', header: 'Active trip', cell: (d: any) => (d.activeTrip ? <Link onClick={(e) => e.stopPropagation()} className="text-sm font-medium text-brand" to={`/admin/deliveries/${d.activeTrip.id}`}>{d.activeTrip.reference}</Link> : <span className="text-ink-400">—</span>) },
                { key: 'p', header: 'Performance', cell: (d: any) => <span className="text-xs">{d.stats.trips} trips · {d.stats.delivered} delivered · {d.stats.failed} failed{d.stats.successRate !== null && <b> · {d.stats.successRate}%</b>}</span> },
              ]}
            />
          )}
        </Card>
        {focus && <DriverPanel key={focus} id={focus} onClose={() => setFocus(null)} onEdit={() => setEdit(list.find((d: any) => d.id === focus))} />}
      </div>
      {edit && <DriverForm driver={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
