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
import { t } from '../../i18n';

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
      toast.success(t('drv.driverSaved'));
      qc.invalidateQueries({ queryKey: ['drivers'] });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title={driver ? t('common.editName', { name: driver.name }) : t('drv.addDriver')} size="lg" footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('inv.save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('auth.fullName')} required><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
        <Field label={t('users.phone')} required><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label={t('drv.signInEMail')} required><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        {!driver && <Field label={t('users.temporaryPassword')} required hint={t('drv.theDriverMustChange')}><Input type="text" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>}
        <Field label={t('drv.licenceNumber')} required><Input value={f.licenseNumber} onChange={(e) => setF({ ...f, licenseNumber: e.target.value })} /></Field>
        <Field label={t('drv.licenceExpiry')}><Input type="date" value={f.licenseExpiry} onChange={(e) => setF({ ...f, licenseExpiry: e.target.value })} /></Field>
        <Field label={t('drv.defaultTruck')}>
          <Select value={f.defaultTruckId} onChange={(e) => setF({ ...f, defaultTruckId: e.target.value })}>
            <option value="">{t('drv.none')}</option>
            {trucks.data?.trucks.map((t: any) => <option key={t.id} value={t.id}>{t.code} · {t.registrationNumber}</option>)}
          </Select>
        </Field>
        <Field label={t('drv.availability')}>
          <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="AVAILABLE">{t('inv.available')}</option>
            <option value="OFF_DUTY">{t('drv.offDuty')}</option>
            <option value="SUSPENDED">{t('cust.suspended')}</option>
          </Select>
        </Field>
        <Field label={t('driver.notes')} className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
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
      <CardHeader title={d.name} subtitle={`${d.phone} · ${d.email}`} actions={<><IconButton icon={Pencil} label={t('common.edit')} onClick={onEdit} /><IconButton icon={X} label={t('common.close')} onClick={onClose} /></>} />
      <div className="p-4">
        <p className="text-sm">{t('drv.licence')} <b>{d.licenseNumber}</b>{d.licenseExpiry && ` · expires ${fmtDate(d.licenseExpiry)}`}</p>
        {d.licenseExpiry && d.licenseExpiry < kigaliToday() && <Alert tone="error" className="mt-2">{t('drv.licenceExpiredTheDriver')}</Alert>}
        <p className="mt-4 mb-2 text-xs font-semibold tracking-wide text-ink-500 uppercase">{t('drv.tripHistory')}</p>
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
        ) : <p className="text-sm text-ink-500">{t('drv.noTripsYet')}</p>}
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
      <PageHeader title={t('admin.nav.drivers')} subtitle={t('drv.driverProfilesAvailabilityActive')} actions={can('drivers.manage') && <Button icon={Plus} onClick={() => setEdit('new')}>{t('drv.addDriver')}</Button>} />
      <div className={focus ? 'grid gap-5 xl:grid-cols-[1fr_420px]' : ''}>
        <Card>
          {q.isLoading ? <LoadingBlock /> : q.error ? <ErrorState error={q.error} /> : !list.length ? (
            <EmptyState icon={UserCog} title={t('drv.noDriversYet')} action={can('drivers.manage') && <Button icon={Plus} onClick={() => setEdit('new')}>{t('drv.addDriver')}</Button>} />
          ) : (
            <DataTable
              rows={list}
              rowKey={(d: any) => d.id}
              onRowClick={(d: any) => setFocus(d.id)}
              selectedKeys={focus ? new Set([focus]) : undefined}
              columns={[
                { key: 'n', header: t('enum.role.DRIVER'), cell: (d: any) => <div><p className="font-medium">{d.name}</p><p className="text-xs text-ink-500">{d.phone}</p></div> },
                { key: 'l', header: t('drv.licence'), cell: (d: any) => <div className="text-xs"><p>{d.licenseNumber}</p><p className={d.licenseExpiry && d.licenseExpiry < today ? 'text-red-600' : 'text-ink-500'}>{d.licenseExpiry ? `exp. ${fmtDate(d.licenseExpiry)}` : 'no expiry set'}</p></div> },
                { key: 't', header: t('enum.issueCategory.VEHICLE'), cell: (d: any) => <span className="text-sm">{d.defaultTruckCode ?? '—'}</span> },
                { key: 's', header: t('drv.availability'), cell: (d: any) => d.accountStatus !== 'ACTIVE' ? <Badge tone="red">{t('drv.accountSuspended')}</Badge> : <Badge tone={d.status === 'AVAILABLE' ? 'green' : d.status === 'OFF_DUTY' ? 'gray' : 'red'}>{d.status.replace('_', ' ').toLowerCase()}</Badge> },
                { key: 'a', header: t('drv.activeTrip'), cell: (d: any) => (d.activeTrip ? <Link onClick={(e) => e.stopPropagation()} className="text-sm font-medium text-brand" to={`/admin/deliveries/${d.activeTrip.id}`}>{d.activeTrip.reference}</Link> : <span className="text-ink-400">—</span>) },
                { key: 'p', header: t('drv.performance'), cell: (d: any) => <span className="text-xs">{d.stats.trips} trips · {d.stats.delivered} delivered · {d.stats.failed} failed{d.stats.successRate !== null && <b> · {d.stats.successRate}%</b>}</span> },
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
