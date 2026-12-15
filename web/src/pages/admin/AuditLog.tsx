import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileClock } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { Badge, Card, Modal, PageHeader, Pagination, SearchInput, Select } from '../../components/ui';
import { t } from '../../i18n';

const ENTITIES = ['order', 'payment', 'delivery', 'delivery_group', 'customer', 'product', 'truck', 'driver', 'user', 'role', 'settings', 'branch', 'report'];

export default function AuditLog() {
  const [q, setQ] = useState('');
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<any>(null);
  const query = qs({ q, entityType, page, pageSize: 50 });
  const r = useQuery({ queryKey: ['audit', query], queryFn: () => api.get(`/admin/audit-logs${query}`), placeholderData: keepPreviousData });
  return (
    <div>
      <PageHeader title={t('admin.nav.audit')} subtitle={t('audit.whoDidWhatAnd')} />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-ink-100 p-3">
          <SearchInput className="w-full sm:w-80" value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t('audit.searchSummariesEG')} />
          <Select className="w-48" aria-label={t('audit.entity')} value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }}>
            <option value="">{t('audit.allRecords')}</option>
            {ENTITIES.map((e) => <option key={e} value={e}>{e.replace('_', ' ')}</option>)}
          </Select>
        </div>
        <DataTable
          rows={r.data?.rows}
          loading={r.isFetching}
          error={r.error}
          rowKey={(a: any) => a.id}
          onRowClick={(a: any) => a.changes && setDetail(a)}
          dense
          empty={{ icon: FileClock, title: t('audit.noAuditEntries') }}
          columns={[
            { key: 't', header: t('whatsapp.when'), cell: (a: any) => <span className="text-xs whitespace-nowrap">{fmtDateTime(a.createdAt)}</span> },
            { key: 'u', header: t('audit.who'), cell: (a: any) => <div className="text-xs"><p className="font-medium">{a.actor ?? t('od.system')}</p><p className="text-ink-500">{a.actorRole?.replace(/_/g, ' ').toLowerCase()}</p></div> },
            { key: 'a', header: t('audit.action'), cell: (a: any) => <Badge tone="gray" dot={false}>{a.action}</Badge> },
            { key: 's', header: t('audit.summary'), cell: (a: any) => <span className="text-sm">{a.summary}</span> },
            { key: 'ip', header: t('audit.ip'), cell: (a: any) => <span className="text-xs text-ink-400">{a.ip ?? ''}</span> },
          ]}
        />
        {r.data && <Pagination page={page} pageSize={50} total={r.data.total} onPage={setPage} />}
      </Card>
      <Modal open={!!detail} onClose={() => setDetail(null)} title={detail?.summary ?? ''} size="lg">
        <pre className="max-h-[60vh] overflow-auto rounded-lg bg-ink-900 p-3 text-xs text-ink-100">{JSON.stringify(detail?.changes, null, 2)}</pre>
      </Modal>
    </div>
  );
}
