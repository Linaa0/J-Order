import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, BadgeCheck, ShieldAlert } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { displayEmail, fmtDateTime, formatMoney } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { MapView } from '../../components/MapView';
import { OrderStatusBadge, PaymentStatusBadge } from '../../components/status';
import { Badge, Button, Card, CardHeader, ConfirmDialog, DL, ErrorState, LoadingBlock, PageHeader, Textarea, useToast } from '../../components/ui';
import { t } from '../../i18n';

export default function CustomerDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const [verify, setVerify] = useState<null | 'VERIFIED' | 'UNVERIFIED'>(null);
  const [notes, setNotes] = useState('');
  const q = useQuery({ queryKey: ['customer', id], queryFn: () => api.get(`/admin/customers/${id}`) });
  useEffect(() => {
    setNotes(q.data?.customer.internalNotes ?? '');
  }, [q.data]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['customer', id] });
  const verifyM = useMutation({ mutationFn: (note: string) => api.post(`/admin/customers/${id}/verification`, { status: verify, note: note || null }), onSuccess: () => { toast.success(t('custd.verificationUpdated')); setVerify(null); refresh(); }, onError: toast.error });
  const saveNotes = useMutation({ mutationFn: (body: any) => api.put(`/admin/customers/${id}`, body), onSuccess: () => { toast.success(t('pay.saved')); refresh(); }, onError: toast.error });
  if (q.isLoading) return <LoadingBlock rows={8} />;
  if (q.error) return <ErrorState error={q.error} />;
  const { customer: c, addresses, orders } = q.data;
  return (
    <div className="space-y-5">
      <PageHeader
        back={<Link to="/admin/customers" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800"><ArrowLeft className="size-4" /> {t('admin.nav.customers')}</Link>}
        title={<span className="flex flex-wrap items-center gap-2">{c.displayName} {c.verificationStatus === 'VERIFIED' ? <Badge tone="green">{t('enum.verification.VERIFIED')}</Badge> : <Badge tone="amber">{t('enum.verification.UNVERIFIED')}</Badge>} {c.accountStatus !== 'ACTIVE' && <Badge tone="red">{t('cust.suspended')}</Badge>}</span>}
        subtitle={t('fix.customerSince', { type: c.customerType === 'BUSINESS' ? t('enum.customerType.BUSINESS') : t('enum.customerType.INDIVIDUAL'), date: fmtDateTime(c.createdAt) })}
        actions={
          can('customers.manage') && (
            <>
              {c.verificationStatus !== 'VERIFIED' ? (
                <Button icon={BadgeCheck} onClick={() => setVerify('VERIFIED')}>{t('custd.markVerified')}</Button>
              ) : (
                <Button variant="secondary" onClick={() => setVerify('UNVERIFIED')}>{t('custd.revokeVerification')}</Button>
              )}
              <Button variant="ghost" icon={ShieldAlert} className={c.accountStatus === 'ACTIVE' ? 'text-red-600' : ''} onClick={() => saveNotes.mutate({ internalNotes: notes || null, accountStatus: c.accountStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' })}>
                {c.accountStatus === 'ACTIVE' ? t('custd.suspendAccount') : t('custd.reactivateAccount')}
              </Button>
            </>
          )
        }
      />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader title={t('custd.details')} />
          <div className="p-4">
            <DL cols={1} items={[
              [t('auth.contactPerson'), c.contactPerson],
              [t('users.phone'), c.phone],
              ['E-mail', displayEmail(c.email) ?? <span className="text-ink-400">{t('custd.hiddenForYourRole')}</span>],
              ['TIN', c.tin],
              [t('auth.purchaseCode'), c.purchaseCode],
              ['E-mail verified', c.emailVerified ? t('common.yes') : 'No'],
              [t('custd.identityVerifiedBy'), c.verifiedBy ? `${c.verifiedBy} · ${fmtDateTime(c.verifiedAt)}` : '—'],
              [t('users.lastSignIn'), fmtDateTime(c.lastLoginAt)],
            ]} />
          </div>
          {can('customers.manage') && (
            <div className="border-t border-ink-100 p-4">
              <p className="mb-1.5 text-xs font-medium text-ink-600">{t('custd.internalNotesStaffOnly')}</p>
              <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
              <Button size="sm" className="mt-2" variant="secondary" loading={saveNotes.isPending} onClick={() => saveNotes.mutate({ internalNotes: notes || null })}>{t('custd.saveNotes')}</Button>
            </div>
          )}
        </Card>
        <Card className="overflow-hidden lg:col-span-2">
          <CardHeader title={t('fix.deliveryLocations', { n: addresses.length })} />
          {addresses.length > 0 && <MapView className="h-56" markers={addresses.map((a: any) => ({ id: a.id, lat: Number(a.latitude), lng: Number(a.longitude), color: '#e8591a', tooltip: a.label }))} />}
          <ul className="divide-y divide-ink-100">
            {addresses.map((a: any) => (
              <li key={a.id} className="px-4 py-2.5 text-sm"><span className="font-medium">{a.label}</span> {a.isDefault && <Badge tone="blue">{t('common.default')}</Badge>}<span className="block text-xs text-ink-500">{a.addressLine}{a.landmark && ` · ${a.landmark}`}</span></li>
            ))}
          </ul>
        </Card>
      </div>
      <Card>
        <CardHeader title={t('dashboard.recentOrders')} />
        <DataTable
          rows={orders}
          rowKey={(o: any) => o.id}
          onRowClick={(o: any) => nav(`/admin/orders/${o.id}`)}
          empty={{ title: t('dashboard.noOrdersYet') }}
          columns={[
            { key: 'n', header: t('ordersList.order'), cell: (o: any) => <span className="font-medium">{o.orderNumber}</span> },
            { key: 'd', header: t('inv.date'), cell: (o: any) => <span className="text-xs">{fmtDateTime(o.createdAt)}</span> },
            { key: 'i', header: t('nav.products'), cell: (o: any) => <span className="text-xs">{o.items.map((i: any) => `${i.name} × ${i.quantity}`).join(', ')}</span> },
            { key: 't', header: t('whatsapp.total'), align: 'right', cell: (o: any) => formatMoney(o.total) },
            { key: 'p', header: t('whatsapp.payment'), cell: (o: any) => <PaymentStatusBadge status={o.paymentStatus} /> },
            { key: 's', header: t('ordersList.status'), cell: (o: any) => <OrderStatusBadge status={o.status} /> },
          ]}
        />
      </Card>
      <ConfirmDialog
        open={!!verify}
        onClose={() => setVerify(null)}
        title={verify === 'VERIFIED' ? t('custd.verifyCustomer') : t('custd.revokeVerification')}
        description={verify === 'VERIFIED' ? t('custd.confirmThatYouChecked') : undefined}
        reasonLabel={t('od.noteOptional')}
        confirmLabel={verify === 'VERIFIED' ? t('custd.markVerified') : t('custd.revoke')}
        loading={verifyM.isPending}
        onConfirm={(note) => verifyM.mutate(note)}
      />
    </div>
  );
}
