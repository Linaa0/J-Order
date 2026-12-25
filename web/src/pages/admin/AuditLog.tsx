import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileClock } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { Badge, Card, Modal, PageHeader, Pagination, SearchInput, Select } from '../../components/ui';
import { ROLE_LABELS, type RoleCode } from '@jgo/shared';
import { t } from '../../lib/i18n';

const ENTITY_LABELS: Record<string, string> = { order: 'Orders', payment: 'Payments', handover: 'Trips', customer: 'Customers', product: 'Products', user: 'Users', role: 'Roles', settings: 'Settings', branch: 'Branches', report: 'Reports' };
/** Readable names for the recorded actions (older versions may have recorded others; those show as recorded). */
const ACTION_LABELS: Record<string, string> = {
  'auth.email_verified': "E-mail confirmed",
  'auth.login': "Signed in",
  'auth.password_change': "Password changed",
  'auth.password_reset': "Password reset",
  'category.create': "Category added",
  'category.update': "Category changed",
  'customer.address_by_staff': "Address added by staff",
  'customer.create_by_staff': "Customer added by staff",
  'customer.profile_update': "Customer updated their profile",
  'customer.register': "Customer signed up",
  'customer.update': "Customer changed",
  'customer.verify': "Customer verified",
  'customer.unverify': "Customer marked unverified",
  'customers.export': "Customers exported",
  'inventory.adjust': "Stock adjusted",
  'inventory.export': "Stock exported",
  'inventory.receive': "Stock received",
  'messages.retry': "Messages sent again",
  'order.accept': "Order accepted",
  'order.cancel': "Order cancelled",
  'order.create': "Order placed",
  'order.customer_cancel': "Order cancelled by the customer",
  'order.delivery_way': "Delivery way changed",
  'order.note': "Note added",
  'order.problem': "Problem reported",
  'order.problem_resolved': "Problem resolved",
  'order.received': "Receipt confirmed",
  'order.whatsapp_sent': "Order sent on WhatsApp",
  'orders.export': "Orders exported",
  'payment.refund': "Payment refunded",
  'payment.reject': "Payment rejected",
  'payment.verify': "Payment confirmed",
  'payment_method.create': "Payment method added",
  'payment_method.update': "Payment method changed",
  'payments.export': "Payments exported",
  'product.create': "Product added",
  'product.image': "Product photo changed",
  'product.update': "Product changed",
  'report.export': "Report exported",
  'role.permissions': "Role permissions changed",
  'settings.logo': "Logo changed",
  'settings.update': "Settings changed",
  'store.handover': "Trip handed to a driver",
  'store.handover_edit': "Driver details changed",
  'template.update': "Message template changed",
  'trip.add': "Order added to a trip",
  'trip.cancel': "Trip cancelled",
  'trip.plan': "Trip planned",
  'trip.remove': "Order removed from a trip",
  'user.create': "User added",
  'user.reset_password': "User's password reset",
  'user.update': "User changed",
};
const ENTITIES = ['order', 'payment', 'handover', 'customer', 'product', 'user', 'role', 'settings', 'branch', 'report'];

export default function AuditLog() {
  const [q, setQ] = useState('');
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<any>(null);
  const query = qs({ q, entityType, page, pageSize: 50 });
  const r = useQuery({ queryKey: ['audit', query], queryFn: () => api.get(`/admin/audit-logs${query}`), placeholderData: keepPreviousData });
  return (
    <div>
      <PageHeader title={t('Audit log')} subtitle={t('Who did what, and when: accepted orders, confirmed payments, handovers to drivers, problems and settings changes.')} />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-ink-100 p-3">
          <SearchInput className="w-full sm:w-80" value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t('Search summaries, e.g. JGO-2026-000012')} />
          <Select className="w-48" aria-label={t('Entity')} value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }}>
            <option value="">{t('All records')}</option>
            {ENTITIES.map((e) => <option key={e} value={e}>{t(ENTITY_LABELS[e] ?? e)}</option>)}
          </Select>
        </div>
        <DataTable
          rows={r.data?.rows}
          loading={r.isFetching}
          error={r.error}
          rowKey={(a: any) => a.id}
          onRowClick={(a: any) => a.changes && setDetail(a)}
          dense
          empty={{ icon: FileClock, title: t('No audit entries') }}
          columns={[
            { key: 't', header: t('When'), cell: (a: any) => <span className="text-xs whitespace-nowrap">{fmtDateTime(a.createdAt)}</span> },
            { key: 'u', header: t('Who'), cell: (a: any) => <div className="text-xs"><p className="font-medium">{a.actor ?? t('System')}</p><p className="text-ink-500">{a.actorRole ? t(ROLE_LABELS[a.actorRole as RoleCode] ?? a.actorRole) : ''}</p></div> },
            { key: 'a', header: t('Action'), cell: (a: any) => <Badge tone="gray" dot={false}>{ACTION_LABELS[a.action] ? t(ACTION_LABELS[a.action]) : a.action}</Badge> },
            { key: 's', header: t('Summary'), cell: (a: any) => <span className="text-sm">{t(a.summary)}</span> },
            { key: 'ip', header: t('IP'), cell: (a: any) => <span className="text-xs text-ink-400">{a.ip ?? ''}</span> },
          ]}
        />
        {r.data && <Pagination page={page} pageSize={50} total={r.data.total} onPage={setPage} />}
      </Card>
      <Modal open={!!detail} onClose={() => setDetail(null)} title={detail?.summary ? t(detail.summary) : ''} size="lg">
        <pre className="max-h-[60vh] overflow-auto rounded-lg bg-ink-900 p-3 text-xs text-ink-100">{JSON.stringify(detail?.changes, null, 2)}</pre>
      </Modal>
    </div>
  );
}
