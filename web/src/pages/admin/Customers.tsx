import { useState } from 'react';
import { useNavigate } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Users } from 'lucide-react';
import { api, download, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { displayEmail, fmtDate, formatMoney } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { Badge, Button, Card, PageHeader, Pagination, SearchInput, Segmented, useToast } from '../../components/ui';
import { t } from '../../i18n';

export default function Customers() {
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [verification, setVerification] = useState<'' | 'VERIFIED' | 'UNVERIFIED'>('');
  const [page, setPage] = useState(1);
  const query = qs({ q, verification, page, pageSize: 25 });
  const r = useQuery({ queryKey: ['customers', query], queryFn: () => api.get(`/admin/customers${query}`), placeholderData: keepPreviousData });
  return (
    <div>
      <PageHeader
        title={t('admin.nav.customers')}
        subtitle={t('cust.individualAndBusinessAccounts')}
        actions={can('reports.export') && <Button variant="secondary" icon={FileSpreadsheet} onClick={() => download(`/admin/customers/export${qs({ q, verification })}`, 'customers.xlsx').catch(toast.error)}>{t('inv.export')}</Button>}
      />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 p-3">
          <SearchInput className="w-full sm:w-80" value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t('cust.nameTinPurchaseCode')} />
          <Segmented value={verification} onChange={(v) => { setVerification(v); setPage(1); }} options={[{ value: '', label: t('notifications.all') }, { value: 'UNVERIFIED', label: t('cust.needsVerification') }, { value: 'VERIFIED', label: t('enum.verification.VERIFIED') }]} />
        </div>
        <DataTable
          rows={r.data?.rows}
          loading={r.isFetching}
          error={r.error}
          rowKey={(c: any) => c.id}
          onRowClick={(c: any) => nav(`/admin/customers/${c.id}`)}
          empty={{ icon: Users, title: t('cust.noCustomersFound') }}
          columns={[
            { key: 'n', header: t('enum.role.CUSTOMER'), cell: (c: any) => <div><p className="font-medium">{c.displayName}</p><p className="text-xs text-ink-500">{c.customerType === 'BUSINESS' ? `Business${c.contactPerson ? ` · ${c.contactPerson}` : ''}` : t('enum.customerType.INDIVIDUAL')}</p></div> },
            { key: 'p', header: t('cust.contact'), cell: (c: any) => <div className="text-xs"><p>{c.phone}</p><p className="text-ink-500">{displayEmail(c.email) ?? ''}</p></div> },
            { key: 'tin', header: t('auth.tin'), cell: (c: any) => <span className="tabular text-xs">{c.tin ?? '—'}</span> },
            { key: 'pc', header: t('auth.purchaseCode'), cell: (c: any) => <span className="text-xs">{c.purchaseCode ?? '—'}</span> },
            { key: 'v', header: t('ordersList.status'), cell: (c: any) => <div className="flex flex-col gap-1">{c.verificationStatus === 'VERIFIED' ? <Badge tone="green">{t('enum.verification.VERIFIED')}</Badge> : <Badge tone="amber">{t('enum.verification.UNVERIFIED')}</Badge>}{c.accountStatus !== 'ACTIVE' && <Badge tone="red">{t('cust.suspended')}</Badge>}</div> },
            { key: 'o', header: t('admin.nav.orders'), align: 'right', cell: (c: any) => c.orders },
            ...(can('payments.view') ? [{ key: 'val', header: t('ov.orderValue'), align: 'right' as const, cell: (c: any) => formatMoney(c.value) }, { key: 'out', header: t('pay.outstanding'), align: 'right' as const, cell: (c: any) => <span className={Number(c.outstanding) > 0 ? 'font-medium text-amber-700' : ''}>{formatMoney(c.outstanding)}</span> }] : []),
            { key: 'l', header: t('cust.lastOrder'), cell: (c: any) => <span className="text-xs">{c.lastOrder ? fmtDate(c.lastOrder) : '—'}</span> },
          ]}
        />
        {r.data && <Pagination page={page} pageSize={25} total={r.data.total} onPage={setPage} />}
      </Card>
    </div>
  );
}
