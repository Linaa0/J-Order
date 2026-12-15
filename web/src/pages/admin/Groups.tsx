import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Combine, List, Map as MapIcon, Scissors, Trash2, Truck, Waypoints, X } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate, fmtDateTime, fmtKg, fmtWindow, formatMoney } from '../../lib/format';
import { DataTable } from '../../components/DataTable';
import { MapView, ROUTE_COLORS } from '../../components/MapView';
import { PlanTripModal, useAckMutation } from '../../components/dispatch';
import { DeliveryStatusBadge, GroupStatusBadge, OrderStatusBadge } from '../../components/status';
import { Alert, Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, EmptyState, ErrorState, IconButton, LoadingBlock, PageHeader, Segmented, Tabs, cx, useToast } from '../../components/ui';
import { t } from '../../i18n';

type Tab = 'CONFIRMED' | 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
const TAB_LABEL: Record<Tab, string> = {
  get CONFIRMED() { return t('grp.awaitingTruck'); },
  get PLANNED() { return t('enum.groupStatus.PLANNED'); },
  get IN_PROGRESS() { return t('grp.delivering'); },
  get COMPLETED() { return t('enum.groupStatus.COMPLETED'); },
  get CANCELLED() { return t('enum.groupStatus.CANCELLED'); },
};

function GroupPanel({ groupId, onClose }: { groupId: number; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const [pick, setPick] = useState<Set<number>>(new Set());
  const [remove, setRemove] = useState<any>(null);
  const [dissolve, setDissolve] = useState(false);
  const [plan, setPlan] = useState(false);
  const q = useQuery({ queryKey: ['group', groupId], queryFn: () => api.get(`/admin/dispatch/groups/${groupId}`) });
  const refresh = () => qc.invalidateQueries({ predicate: (x) => ['group', 'groups', 'dispatch-board', 'admin-orders'].includes(String(x.queryKey[0])) });
  const split = useAckMutation((b: Record<string, unknown>) => api.post(`/admin/dispatch/groups/${groupId}/split`, b), () => {
    toast.success(t('grp.groupSplit'));
    setPick(new Set());
    refresh();
  });
  const removeM = useMutation({
    mutationFn: ({ orderId, reason }: { orderId: number; reason: string }) => api.del(`/admin/dispatch/groups/${groupId}/orders/${orderId}?reason=${encodeURIComponent(reason)}`),
    onSuccess: (r: any) => {
      toast.success(r.dissolved ? t('grp.orderRemovedGroupDissolved') : t('grp.orderRemovedFromGroup'));
      setRemove(null);
      refresh();
      if (r.dissolved) onClose();
    },
    onError: toast.error,
  });
  const dissolveM = useMutation({
    mutationFn: (reason: string) => api.post(`/admin/dispatch/groups/${groupId}/dissolve`, { reason }),
    onSuccess: () => {
      toast.success(t('grp.groupDissolvedOrdersAre'));
      setDissolve(false);
      refresh();
      onClose();
    },
    onError: toast.error,
  });
  if (q.isLoading) return <Card className="p-4"><LoadingBlock /></Card>;
  if (q.error) return <Card><ErrorState error={q.error} /></Card>;
  const g = q.data.group;
  const editable = g.status === 'CONFIRMED' && can('dispatch.manage_groups');
  const comp = g.composition;
  return (
    <Card className="overflow-hidden">
      <CardHeader
        title={<span className="flex items-center gap-2">{g.reference} <GroupStatusBadge status={g.status} /></span>}
        subtitle={`${g.source === 'SUGGESTED' ? t('grp.fromSuggestion') : t('fix.manual')} · ${t('fix.created', { date: fmtDateTime(g.createdAt) })}${g.plannedDate ? ` · ${t('fix.forDate', { date: fmtDate(g.plannedDate) })}` : ''}`}
        actions={<IconButton icon={X} label={t('common.close')} onClick={onClose} />}
      />
      <div className="grid grid-cols-4 gap-2 border-b border-ink-100 p-4 text-sm">
        <div><p className="text-xs text-ink-500">{t('admin.nav.customers')}</p><p className="font-semibold">{new Set(g.orders.map((o: any) => o.customerId)).size}</p></div>
        <div><p className="text-xs text-ink-500">{t('grp.cylinders')}</p><p className="tabular font-semibold">{g.totalQuantity}</p></div>
        <div><p className="text-xs text-ink-500">{t('orders.weight')}</p><p className="tabular font-semibold">{fmtKg(g.totalWeightKg)}</p></div>
        <div><p className="text-xs text-ink-500">{t('grp.value')}</p><p className="tabular font-semibold">{formatMoney(g.totalValue)}</p></div>
      </div>
      {(comp.errors.length > 0 || comp.warnings.length > 0) && (
        <div className="space-y-2 border-b border-ink-100 p-3">
          {comp.errors.map((e: any) => <Alert key={e.code} tone="error">{e.message}</Alert>)}
          {comp.warnings.map((e: any) => <Alert key={e.code} tone="warning">{e.message}</Alert>)}
        </div>
      )}
      <MapView className="h-56" markers={g.orders.map((o: any, i: number) => ({ id: o.id, lat: o.lat, lng: o.lng, label: i + 1, color: pick.has(o.id) ? '#e8591a' : '#0b6bcb', tooltip: o.customerName }))} />
      <ul className="divide-y divide-ink-100">
        {g.orders.map((o: any, i: number) => (
          <li key={o.id} className="flex items-start gap-2.5 px-4 py-2.5">
            {editable && <div className="pt-0.5"><Checkbox label={<span className="sr-only">{t('grp.selectForSplit')}</span>} checked={pick.has(o.id)} onChange={(v) => setPick((p) => { const n = new Set(p); if (v) n.add(o.id); else n.delete(o.id); return n; })} /></div>}
            <span className="tabular mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-ink-800 text-[10px] font-semibold text-white">{i + 1}</span>
            <div className="min-w-0 flex-1 text-sm">
              <Link to={`/admin/orders/${o.id}`} className="font-medium hover:text-brand">{o.customerName}</Link>
              <p className="text-xs text-ink-500">{o.orderNumber} · {fmtKg(o.weightKg)} · {o.totalQuantity} cyl. · {fmtWindow(o.windowStart, o.windowEnd)}</p>
              <p className="text-xs text-ink-400">{o.addressLine}</p>
            </div>
            <OrderStatusBadge status={o.status} />
            {editable && <IconButton icon={Trash2} label={t('grp.removeFromGroup')} className="hover:text-red-600" onClick={() => setRemove(o)} />}
          </li>
        ))}
      </ul>
      {g.delivery && (
        <div className="border-t border-ink-100 px-4 py-3 text-sm">
          {t('od.trip')} <Link to={`/admin/deliveries/${g.delivery.id}`} className="font-medium text-brand hover:underline">{g.delivery.reference}</Link> <DeliveryStatusBadge status={g.delivery.status} />
        </div>
      )}
      <div className="flex flex-wrap gap-2 border-t border-ink-100 p-3">
        {g.status === 'CONFIRMED' && can('dispatch.assign') && (
          <Button icon={Truck} onClick={() => setPlan(true)}>{t('grp.assignTruckDriver')}</Button>
        )}
        {editable && (
          <>
            <Button variant="secondary" icon={Scissors} disabled={pick.size < 2 || g.orders.length - pick.size < 2} onClick={() => split.mutate({ orderIds: [...pick] })} title={t('grp.selectAtLeastTwo')}>
              {t('grp.splitSelected')}
            </Button>
            <Button variant="ghost" className="text-red-600" onClick={() => setDissolve(true)}>{t('grp.dissolve')}</Button>
          </>
        )}
        {g.status === 'PLANNED' && <p className="text-xs text-ink-500">{t('grp.toChangeThisGroup')}</p>}
      </div>
      <details className="border-t border-ink-100 px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium">{t('grp.groupAuditTrail')}</summary>
        <ul className="mt-2 space-y-1.5">
          {g.auditTrail.map((a: any) => (
            <li key={a.id} className="text-xs"><span className="text-ink-800">{a.summary}</span><br /><span className="text-ink-500">{a.actor ?? t('od.system')} · {fmtDateTime(a.created_at)}</span></li>
          ))}
        </ul>
      </details>
      <PlanTripModal open={plan} onClose={() => { setPlan(false); refresh(); }} target={{ groupId: g.id, label: g.reference, weightKg: g.totalWeightKg, stops: g.orders.length, plannedDate: g.plannedDate, allReady: g.orders.every((o: any) => o.status === 'READY_FOR_DISPATCH') }} />
      <ConfirmDialog open={!!remove} onClose={() => setRemove(null)} title={t('fix.removeRef', { ref: remove?.orderNumber })} description={g.orders.length <= 2 ? t('grp.onlyOneOrderWould') : t('grp.theOrderBecomesA')} reasonLabel={t('od.reason')} reasonRequired tone="danger" confirmLabel={t('common.remove')} loading={removeM.isPending} onConfirm={(reason) => removeM.mutate({ orderId: remove.id, reason })} />
      <ConfirmDialog open={dissolve} onClose={() => setDissolve(false)} title={t('fix.dissolveRef', { ref: g.reference })} description={t('grp.allOrdersReturnTo')} reasonLabel={t('od.reason')} reasonRequired tone="danger" confirmLabel={t('grp.dissolve')} loading={dissolveM.isPending} onConfirm={(r) => dissolveM.mutate(r)} />
      {split.dialog}
    </Card>
  );
}

export default function Groups() {
  const [sp, setSp] = useSearchParams();
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('CONFIRMED');
  const [view, setView] = useState<'map' | 'table'>('table');
  const [mergeSel, setMergeSel] = useState<Set<number>>(new Set());
  const focusId = sp.get('focus') ? Number(sp.get('focus')) : null;
  const q = useQuery({ queryKey: ['groups', 'all'], queryFn: () => api.get('/admin/dispatch/groups?status=CONFIRMED,PLANNED,IN_PROGRESS,COMPLETED,CANCELLED'), refetchInterval: 30_000 });
  const merge = useAckMutation((b: Record<string, unknown>) => api.post('/admin/dispatch/groups/merge', b), () => {
    toast.success(t('grp.groupsMerged'));
    setMergeSel(new Set());
    qc.invalidateQueries({ predicate: (x) => ['groups', 'group', 'dispatch-board'].includes(String(x.queryKey[0])) });
  });
  useEffect(() => {
    if (focusId && q.data) {
      const g = q.data.groups.find((x: any) => x.id === focusId);
      if (g) setTab(g.status);
    }
  }, [focusId, q.data]);
  const groups = useMemo(() => (q.data?.groups ?? []).filter((g: any) => g.status === tab), [q.data, tab]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    (q.data?.groups ?? []).forEach((g: any) => (c[g.status] = (c[g.status] ?? 0) + 1));
    return c;
  }, [q.data]);
  const setFocus = (id: number | null) => setSp(id ? { focus: String(id) } : {}, { replace: true });

  return (
    <div>
      <PageHeader
        title={t('admin.nav.groupedDeliveries')}
        subtitle="Orders from different customers planned onto one trip. Each customer's order stays separate."
        actions={
          <>
            {tab === 'CONFIRMED' && can('dispatch.manage_groups') && mergeSel.size >= 2 && (
              <Button icon={Combine} loading={merge.isPending} onClick={() => merge.mutate({ groupIds: [...mergeSel] })}>
                Merge {mergeSel.size} groups
              </Button>
            )}
            <Link to="/admin/dispatch"><Button variant="secondary" icon={Waypoints}>{t('grp.suggestionsUnassignedOrders')}</Button></Link>
            <Segmented value={view} onChange={setView} options={[{ value: 'table', label: t('grp.table'), icon: List }, { value: 'map', label: t('grp.map'), icon: MapIcon }]} />
          </>
        }
      />
      <Tabs className="mb-4" value={tab} onChange={(v) => { setTab(v); setMergeSel(new Set()); }} tabs={(Object.keys(TAB_LABEL) as Tab[]).map((t) => ({ value: t, label: TAB_LABEL[t], count: counts[t] ?? 0 }))} />
      <div className={cx('grid gap-5', focusId && 'xl:grid-cols-[1fr_460px]')}>
        <Card className="overflow-hidden">
          {q.isLoading ? (
            <LoadingBlock />
          ) : q.error ? (
            <ErrorState error={q.error} />
          ) : !groups.length ? (
            <EmptyState icon={Waypoints} title={t('fix.noGroups')} description={tab === 'CONFIRMED' ? t('grp.confirmASuggestionOr') : undefined} />
          ) : view === 'map' ? (
            <MapView
              className="h-[560px]"
              markers={groups.flatMap((g: any, gi: number) => g.orders.map((o: any) => ({ id: `${g.id}-${o.id}`, lat: o.lat, lng: o.lng, color: ROUTE_COLORS[gi % ROUTE_COLORS.length], faded: !!focusId && focusId !== g.id, tooltip: <span className="text-xs"><b>{g.reference}</b><br />{o.customerName} · {fmtKg(o.weightKg)}</span>, onClick: () => setFocus(g.id) })))}
            />
          ) : (
            <DataTable
              rows={groups}
              rowKey={(g: any) => g.id}
              onRowClick={(g: any) => setFocus(g.id)}
              selectedKeys={focusId ? new Set([focusId]) : undefined}
              columns={[
                ...(tab === 'CONFIRMED' && can('dispatch.manage_groups')
                  ? [{ key: 'sel', header: '', cell: (g: any) => <span onClick={(e) => e.stopPropagation()}><Checkbox label={<span className="sr-only">{t('grp.selectForMerge')}</span>} checked={mergeSel.has(g.id)} onChange={(v) => setMergeSel((p) => { const n = new Set(p); if (v) n.add(g.id); else n.delete(g.id); return n; })} /></span> }]
                  : []),
                { key: 'ref', header: t('ao.group'), cell: (g: any) => <span className="font-medium">{g.reference}</span> },
                { key: 'cust', header: t('admin.nav.customers'), cell: (g: any) => <span className="line-clamp-2 max-w-[280px] text-xs text-ink-600">{g.orders.map((o: any) => o.customerName).join(', ')}</span> },
                { key: 'n', header: t('admin.nav.orders'), align: 'right', cell: (g: any) => g.orders.length },
                { key: 'q', header: t('grp.cylinders'), align: 'right', cell: (g: any) => g.totalQuantity },
                { key: 'w', header: t('orders.weight'), align: 'right', cell: (g: any) => fmtKg(g.totalWeightKg) },
                { key: 'v', header: t('grp.value'), align: 'right', cell: (g: any) => formatMoney(g.totalValue) },
                { key: 'd', header: t('enum.groupStatus.PLANNED'), cell: (g: any) => <span className="text-xs">{g.plannedDate ? fmtDate(g.plannedDate) : '—'}</span> },
                { key: 't', header: t('od.trip'), cell: (g: any) => (g.delivery ? <span className="text-xs">{g.delivery.reference} · {g.delivery.truckReg}{g.delivery.driverName ? ` · ${g.delivery.driverName}` : <Badge tone="amber" className="ml-1">{t('grp.noDriver')}</Badge>}</span> : <span className="text-xs text-ink-400">—</span>) },
                { key: 's', header: t('ordersList.status'), cell: (g: any) => <GroupStatusBadge status={g.status} /> },
              ]}
            />
          )}
        </Card>
        {focusId && <GroupPanel key={focusId} groupId={focusId} onClose={() => setFocus(null)} />}
      </div>
      {merge.dialog}
    </div>
  );
}
