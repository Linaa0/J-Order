import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Pencil, Plus, ShieldCheck } from 'lucide-react';
import { PERMISSIONS, type Permission } from '@jgo/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { Alert, Badge, Button, Card, CardHeader, Checkbox, Field, IconButton, Input, Modal, PageHeader, Pagination, SearchInput, Select, Tabs, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { roleLabel } from '../../lib/labels';

function UserForm({ user, roles, onClose }: { user: any | null; roles: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const staffRoles = roles.filter((r) => r.isStaff);
  const [f, setF] = useState({ fullName: user?.fullName ?? '', email: user?.email ?? '', phone: user?.phone ?? '', roleId: String(roles.find((r) => r.code === user?.roleCode)?.id ?? staffRoles[0]?.id ?? ''), status: user?.status ?? 'ACTIVE', password: '' });
  const m = useMutation({
    mutationFn: () => {
      const body: any = { fullName: f.fullName, email: f.email, phone: f.phone || null, roleId: Number(f.roleId), status: f.status };
      return user ? api.put(`/admin/users/${user.id}`, body) : api.post('/admin/users', { ...body, password: f.password });
    },
    onSuccess: () => { toast.success(t('users.userSaved')); qc.invalidateQueries({ queryKey: ['users'] }); onClose(); },
    onError: toast.error,
  });
  return (
    <Modal open onClose={onClose} title={user ? t('common.editName', { name: user.fullName }) : t('users.newStaffUser')} footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('inv.save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('auth.fullName')} required className="sm:col-span-2"><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
        <Field label={t('od.email')} required><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label={t('users.phone')}><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label={t('users.role')} required>
          <Select value={f.roleId} onChange={(e) => setF({ ...f, roleId: e.target.value })}>
            {staffRoles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
        </Field>
        <Field label={t('ordersList.status')}>
          <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="ACTIVE">{t('ordersList.active')}</option>
            <option value="SUSPENDED">{t('cust.suspended')}</option>
          </Select>
        </Field>
        {!user && <Field label={t('users.temporaryPassword')} required className="sm:col-span-2" hint={t('users.atLeast10Characters')}><Input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>}
      </div>
      <p className="mt-3 text-xs text-ink-500">{t('users.driversAreAddedFrom')}</p>
    </Modal>
  );
}

function ResetPassword({ user, onClose }: { user: any; onClose: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState('');
  const m = useMutation({ mutationFn: () => api.post(`/admin/users/${user.id}/reset-password`, { password: pw }), onSuccess: () => { toast.success(t('users.temporaryPasswordSetThe')); onClose(); }, onError: toast.error });
  return (
    <Modal open onClose={onClose} title={`${t('users.resetPassword')} · ${user.fullName}`} size="sm" footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{t('users.setPassword')}</Button></>}>
      <Field label={t('users.temporaryPassword')} hint={t('users.shareItSecurelyThe')}><Input value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
    </Modal>
  );
}

function RolesMatrix({ data }: { data: any }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const editable = data.roles.filter((r: any) => !['SUPER_ADMIN', 'CUSTOMER'].includes(r.code));
  const [roleId, setRoleId] = useState<number>(editable[0]?.id);
  const role = data.roles.find((r: any) => r.id === roleId);
  const [perms, setPerms] = useState<Set<string>>(new Set(role?.permissions));
  useEffect(() => {
    setPerms(new Set(role?.permissions));
  }, [roleId, data]); // eslint-disable-line
  const m = useMutation({ mutationFn: () => api.put(`/admin/roles/${roleId}/permissions`, { permissions: [...perms] }), onSuccess: () => { toast.success(t('users.permissionsUpdated')); qc.invalidateQueries({ queryKey: ['roles'] }); }, onError: toast.error });
  if (!role) return null;
  const isDriver = role.code === 'DRIVER';
  return (
    <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
      <Card>
        <ul className="p-2">
          {data.roles.map((r: any) => (
            <li key={r.id}>
              <button disabled={['SUPER_ADMIN', 'CUSTOMER'].includes(r.code)} onClick={() => setRoleId(r.id)} className={`w-full rounded-lg px-3 py-2 text-left text-sm disabled:opacity-60 ${r.id === roleId ? 'bg-brand/8 font-medium text-brand' : 'hover:bg-ink-50'}`}>
                {r.name}
                <span className="block text-xs font-normal text-ink-500">{r.users} user(s) · {r.permissions.length} permissions{r.code === 'SUPER_ADMIN' ? ' · all' : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardHeader title={t('fix.rolePermissions', { role: roleLabel(role.code) })} subtitle={role.description} actions={can('roles.manage') && <Button size="sm" loading={m.isPending} onClick={() => m.mutate()}>{t('common.saveChanges')}</Button>} />
        {!can('roles.manage') && <Alert tone="info" className="m-4">{t('users.onlyASuperAdministrator')}</Alert>}
        <div className="grid gap-5 p-4 md:grid-cols-2">
          {data.modules.map((mod: any) => (
            <div key={mod.module}>
              <p className="mb-2 text-xs font-semibold tracking-wide text-ink-500 uppercase">{mod.module}</p>
              <div className="space-y-2">
                {mod.permissions.map((p: Permission) => (
                  <Checkbox
                    key={p}
                    label={<span>{PERMISSIONS[p]} <code className="ml-1 text-[10px] text-ink-400">{p}</code></span>}
                    checked={perms.has(p)}
                    disabled={!can('roles.manage') || (isDriver && p !== 'deliveries.execute')}
                    onChange={(v) => setPerms((s) => { const n = new Set(s); if (v) n.add(p); else n.delete(p); return n; })}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

export default function Users() {
  const [tab, setTab] = useState<'users' | 'roles'>('users');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<any | null | 'new'>(null);
  const [reset, setReset] = useState<any>(null);
  const users = useQuery({ queryKey: ['users', q, page], queryFn: () => api.get(`/admin/users?q=${encodeURIComponent(q)}&page=${page}&pageSize=25`), placeholderData: keepPreviousData });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get('/admin/roles') });
  return (
    <div>
      <PageHeader title={t('admin.nav.users')} subtitle={t('users.staffAccountsAndRole')} actions={tab === 'users' && <Button icon={Plus} onClick={() => setEdit('new')} disabled={!roles.data}>{t('users.newStaffUser')}</Button>} />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'users', label: t('users.staffUsers') }, { value: 'roles', label: t('users.rolesPermissions') }]} />
      {tab === 'users' ? (
        <Card>
          <div className="border-b border-ink-100 p-3"><SearchInput className="w-full sm:w-72" value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t('users.nameOrEMail')} /></div>
          <DataTable
            rows={users.data?.rows}
            loading={users.isFetching}
            error={users.error}
            rowKey={(u: any) => u.id}
            columns={[
              { key: 'n', header: t('users.user'), cell: (u: any) => <div><p className="font-medium">{u.fullName}</p><p className="text-xs text-ink-500">{u.email}</p></div> },
              { key: 'r', header: t('users.role'), cell: (u: any) => <span className="inline-flex items-center gap-1.5 text-sm"><ShieldCheck className="size-3.5 text-ink-400" />{u.roleName}</span> },
              { key: 's', header: t('ordersList.status'), cell: (u: any) => <div className="flex gap-1">{u.status === 'ACTIVE' ? <Badge tone="green">{t('ordersList.active')}</Badge> : <Badge tone="red">{t('cust.suspended')}</Badge>}{u.mustChangePassword && <Badge tone="amber">{t('users.tempPassword')}</Badge>}</div> },
              { key: 'l', header: t('users.lastSignIn'), cell: (u: any) => <span className="text-xs">{fmtDateTime(u.lastLoginAt)}</span> },
              { key: 'a', header: '', cell: (u: any) => ['DRIVER', 'CUSTOMER'].includes(u.roleCode) ? null : <span className="flex justify-end gap-1"><IconButton icon={KeyRound} label={t('users.resetPassword')} onClick={() => setReset(u)} /><IconButton icon={Pencil} label={t('common.edit')} onClick={() => setEdit(u)} /></span> },
            ]}
          />
          {users.data && <Pagination page={page} pageSize={25} total={users.data.total} onPage={setPage} />}
        </Card>
      ) : roles.data ? <RolesMatrix data={roles.data} /> : null}
      {edit && roles.data && <UserForm user={edit === 'new' ? null : edit} roles={roles.data.roles} onClose={() => setEdit(null)} />}
      {reset && <ResetPassword user={reset} onClose={() => setReset(null)} />}
    </div>
  );
}
