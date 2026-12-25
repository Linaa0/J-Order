import { t } from '../../lib/i18n';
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
  const verifyM = useMutation({ mutationFn: (note: string) => api.post(`/admin/customers/${id}/verification`, { status: verify, note: note || null }), onSuccess: () => { toast.success(t('Verification updated')); setVerify(null); refresh(); }, onError: toast.error });
  const saveNotes = useMutation({ mutationFn: (body: any) => api.put(`/admin/customers/${id}`, body), onSuccess: () => { toast.success(t('Saved')); refresh(); }, onError: toast.error });
  if (q.isLoading) return <LoadingBlock rows={8} />;
  if (q.error) return <ErrorState error={q.error} />;
  const { customer: c, addresses, orders } = q.data;
  return (
    <div className="space-y-5">
      <PageHeader
        back={<Link to="/admin/customers" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800"><ArrowLeft className="size-4" />{' '}{t('Customers')}</Link>}
        title={<span className="flex flex-wrap items-center gap-2">{c.displayName} {c.verificationStatus === 'VERIFIED' ? <Badge tone="green">{t('Verified')}</Badge> : <Badge tone="amber">{t('Unverified')}</Badge>} {c.accountStatus !== 'ACTIVE' && <Badge tone="red">{t('Suspended')}</Badge>}</span>}
        subtitle={c.customerType === 'BUSINESS' ? t('Business customer since {date}', { date: fmtDateTime(c.createdAt) }) : t('Individual customer since {date}', { date: fmtDateTime(c.createdAt) })}
        actions={
          can('customers.manage') && (
            <>
              {c.verificationStatus !== 'VERIFIED' ? (
                <Button icon={BadgeCheck} onClick={() => setVerify('VERIFIED')}>{t('Mark verified')}</Button>
              ) : (
                <Button variant="secondary" onClick={() => setVerify('UNVERIFIED')}>{t('Revoke verification')}</Button>
              )}
              <Button variant="ghost" icon={ShieldAlert} className={c.accountStatus === 'ACTIVE' ? 'text-red-600' : ''} onClick={() => saveNotes.mutate({ internalNotes: notes || null, accountStatus: c.accountStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' })}>
                {c.accountStatus === 'ACTIVE' ? t('Suspend account') : t('Reactivate account')}
              </Button>
            </>
          )
        }
      />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader title={t('Details')} />
          <div className="p-4">
            <DL cols={1} items={[
              ['Contact person', c.contactPerson],
              ['Phone', c.phone],
              ['E-mail', displayEmail(c.email) ?? <span className="text-ink-400">{t('hidden for your role')}</span>],
              ['TIN', c.tin],
              ['Purchase code', c.purchaseCode],
              ['E-mail verified', c.emailVerified ? t('Yes') : t('No')],
              ['Identity verified by', c.verifiedBy ? `${c.verifiedBy} · ${fmtDateTime(c.verifiedAt)}` : '—'],
              ['Last sign-in', fmtDateTime(c.lastLoginAt)],
            ]} />
          </div>
          {can('customers.manage') && (
            <div className="border-t border-ink-100 p-4">
              <p className="mb-1.5 text-xs font-medium text-ink-600">{t('Internal notes (staff only)')}</p>
              <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
              <Button size="sm" className="mt-2" variant="secondary" loading={saveNotes.isPending} onClick={() => saveNotes.mutate({ internalNotes: notes || null })}>{t('Save notes')}</Button>
            </div>
          )}
        </Card>
        <Card className="overflow-hidden lg:col-span-2">
          <CardHeader title={t('Delivery locations ({n})', { n: addresses.length })} />
          {addresses.length > 0 && <MapView className="h-56" markers={addresses.map((a: any) => ({ id: a.id, lat: Number(a.latitude), lng: Number(a.longitude), color: '#e8591a', tooltip: a.label }))} />}
          <ul className="divide-y divide-ink-100">
            {addresses.map((a: any) => (
              <li key={a.id} className="px-4 py-2.5 text-sm"><span className="font-medium">{a.label}</span> {a.isDefault && <Badge tone="blue">{t('Default')}</Badge>}<span className="block text-xs text-ink-500">{a.addressLine}{a.landmark && ` · ${a.landmark}`}</span></li>
            ))}
          </ul>
        </Card>
      </div>
      <Card>
        <CardHeader title={t('Recent orders')} />
        <DataTable
          rows={orders}
          rowKey={(o: any) => o.id}
          onRowClick={(o: any) => nav(`/admin/orders/${o.id}`)}
          empty={{ title: t('No orders yet') }}
          columns={[
            { key: 'n', header: t('Order'), cell: (o: any) => <span className="font-medium">{o.orderNumber}</span> },
            { key: 'd', header: t('Date'), cell: (o: any) => <span className="text-xs">{fmtDateTime(o.createdAt)}</span> },
            { key: 'i', header: t('Products'), cell: (o: any) => <span className="text-xs">{o.items.map((i: any) => `${i.name} × ${i.quantity}`).join(', ')}</span> },
            { key: 't', header: t('Total'), align: 'right', cell: (o: any) => formatMoney(o.total) },
            { key: 'p', header: t('Payment'), cell: (o: any) => <PaymentStatusBadge status={o.paymentStatus} /> },
            { key: 's', header: t('Status'), cell: (o: any) => <OrderStatusBadge status={o.status} /> },
          ]}
        />
      </Card>
      <ConfirmDialog
        open={!!verify}
        onClose={() => setVerify(null)}
        title={verify === 'VERIFIED' ? t('Verify customer') : t('Revoke verification')}
        description={verify === 'VERIFIED' ? t('Confirm that you checked the name, TIN and purchase code against official documents.') : undefined}
        reasonLabel={t('Note (optional)')}
        confirmLabel={verify === 'VERIFIED' ? t('Mark verified') : t('Revoke')}
        loading={verifyM.isPending}
        onConfirm={(note) => verifyM.mutate(note)}
      />
    </div>
  );
}
