import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ClipboardList, ShoppingCart } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { fmtDate, fmtDateTime, fmtWindow, formatMoney } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { OrderStatusBadge, PaymentStatusBadge } from '../../components/status';
import { Button, Card, PageHeader, Pagination, Segmented } from '../../components/ui';
import { t } from '../../lib/i18n';

const FILTERS = {
  all: undefined,
  active: 'NEW,AWAITING_PAYMENT,READY_AT_STORE,ON_THE_WAY,PROBLEM_REPORTED',
  delivered: 'DELIVERED',
  closed: 'CANCELLED',
} as const;

export default function CustomerOrders() {
  const nav = useNavigate();
  const [filter, setFilter] = useState<keyof typeof FILTERS>('all');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['customer-orders', filter, page],
    queryFn: () => api.get(`/customer/orders${qs({ status: FILTERS[filter], page, pageSize: 15 })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <div>
      <PageHeader
        title={t('My orders')}
        subtitle={t('Track deliveries, download invoices and manage payments.')}
        actions={
          <Link to="/app/shop">
            <Button icon={ShoppingCart}>{t('New order')}</Button>
          </Link>
        }
      />
      <div className="mb-3">
        <Segmented
          value={filter}
          onChange={(v) => {
            setFilter(v);
            setPage(1);
          }}
          options={[
            { value: 'all', label: t('All') },
            { value: 'active', label: t('Active') },
            { value: 'delivered', label: t('Delivered') },
            { value: 'closed', label: t('Cancelled') },
          ]}
        />
      </div>
      <Card>
        <DataTable
          rows={q.data?.rows}
          loading={q.isFetching}
          error={q.error}
          onRetry={() => q.refetch()}
          rowKey={(r: any) => r.id}
          onRowClick={(r: any) => nav(`/app/orders/${r.id}`)}
          empty={{ icon: ClipboardList, title: t('No orders here'), description: t('Orders you place will appear here.') }}
          columns={[
            { key: 'n', header: t('Order'), cell: (r: any) => <div><p className="font-medium">{r.orderNumber}</p><p className="text-xs text-ink-500">{fmtDateTime(r.createdAt)}</p></div> },
            { key: 'items', header: t('Products'), cell: (r: any) => <span className="text-ink-700">{r.items.map((i: any) => `${i.name} × ${i.quantity}`).join(', ')}</span>, className: 'max-w-[280px]' },
            { key: 'del', header: t('Delivery'), cell: (r: any) => <span className="text-xs text-ink-600">{r.preferredDate ? `${fmtDate(r.preferredDate)} · ${fmtWindow(r.preferredWindowStart, r.preferredWindowEnd)}` : t('Earliest available')}</span> },
            { key: 'total', header: t('Total'), align: 'right', cell: (r: any) => <span className="font-medium">{formatMoney(r.total)}</span> },
            { key: 'pay', header: t('Payment'), cell: (r: any) => <PaymentStatusBadge status={r.paymentStatus} /> },
            { key: 'st', header: t('Status'), cell: (r: any) => <OrderStatusBadge status={r.status} customer /> },
          ]}
        />
        {q.data && <Pagination page={page} pageSize={15} total={q.data.total} onPage={setPage} />}
      </Card>
    </div>
  );
}
