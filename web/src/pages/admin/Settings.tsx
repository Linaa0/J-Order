import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImageUp, Plus, Save, Trash2 } from 'lucide-react';
import type { AllSettings, SettingsKey } from '@jgo/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime } from '../../lib/format';
import { LocationPicker } from '../../components/MapView';
import { Alert, Badge, Button, Card, CardHeader, Checkbox, ErrorState, Field, IconButton, Input, LoadingBlock, Modal, PageHeader, Select, Tabs, Textarea, useToast } from '../../components/ui';
import { t } from '../../i18n';

type Tab = 'company' | 'branding' | 'fleet' | 'dispatch' | 'fees' | 'scheduling' | 'orders' | 'payments' | 'branches' | 'templates';

function useSaveSection() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ key, value }: { key: SettingsKey; value: unknown }) => api.put(`/admin/settings/${key}`, value as Record<string, unknown>),
    onSuccess: () => {
      toast.success(t('set.settingsSaved'));
      qc.invalidateQueries({ queryKey: ['admin-settings'] });
      qc.invalidateQueries({ queryKey: ['public-config'] });
      qc.invalidateQueries({ queryKey: ['dispatch-board'] });
    },
    onError: toast.error,
  });
}

function Section<K extends SettingsKey>({ k, initial, title, subtitle, children }: { k: K; initial: AllSettings[K]; title: string; subtitle?: string; children: (v: AllSettings[K], set: (v: AllSettings[K]) => void) => ReactNode }) {
  const [v, setV] = useState(initial);
  useEffect(() => {
    setV(initial);
  }, [initial]);
  const save = useSaveSection();
  return (
    <Card>
      <CardHeader title={title} subtitle={subtitle} actions={<Button size="sm" icon={Save} loading={save.isPending} onClick={() => save.mutate({ key: k, value: v })}>{t('inv.save')}</Button>} />
      <div className="p-4">{children(v, setV)}</div>
    </Card>
  );
}

const numIn = (v: number, on: (n: number) => void, step = 1) => <Input type="number" step={step} value={Number.isFinite(v) ? v : ''} onChange={(e) => on(Number(e.target.value))} />;

function PaymentMethods() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['payment-methods-admin'], queryFn: () => api.get('/admin/payments/methods') });
  const [edit, setEdit] = useState<any>(null);
  const m = useMutation({
    mutationFn: (x: any) => (x.id ? api.put(`/admin/payment-methods/${x.id}`, x) : api.post('/admin/payment-methods', x)),
    onSuccess: () => { toast.success(t('set.paymentMethodSaved')); setEdit(null); qc.invalidateQueries({ queryKey: ['payment-methods-admin'] }); qc.invalidateQueries({ queryKey: ['payment-methods'] }); },
    onError: toast.error,
  });
  return (
    <Card>
      <CardHeader title={t('set.paymentMethods')} subtitle={t('set.methodsCustomersCanChoose')} actions={<Button size="sm" icon={Plus} onClick={() => setEdit({ code: '', name: '', kind: 'MOBILE_MONEY', instructions: '', payOnDelivery: false, requiresReference: true, active: true, sortOrder: 9 })}>{t('set.addMethod')}</Button>} />
      <ul className="divide-y divide-ink-100">
        {q.data?.methods.map((x: any) => (
          <li key={x.id} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
            <div>
              <p className="font-medium">{x.name} {!x.active && <Badge tone="gray">{t('set.disabled')}</Badge>} {x.payOnDelivery && <Badge tone="blue">{t('set.payOnDelivery')}</Badge>}</p>
              <p className="text-xs text-ink-500">{x.kind.replace('_', ' ').toLowerCase()} · {x.requiresReference ? 'transaction reference required' : 'no reference needed'}</p>
              {x.instructions ? <p className="mt-1 text-xs whitespace-pre-line text-ink-600">{x.instructions}</p> : <p className="mt-1 text-xs text-amber-700">{t('set.noPaymentInstructionsYet')}</p>}
            </div>
            <Button size="xs" variant="secondary" onClick={() => setEdit(x)}>{t('common.edit')}</Button>
          </li>
        ))}
      </ul>
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? t('common.editName', { name: edit.name }) : t('set.newPaymentMethod')} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>{t('common.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate({ ...edit, instructions: edit.instructions || null })}>{t('inv.save')}</Button></>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('od.name')} required><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label={t('set.code')} required><Input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></Field>
            <Field label={t('od.type')}>
              <Select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>
                <option value="MOBILE_MONEY">{t('enum.paymentMethodKind.MOBILE_MONEY')}</option>
                <option value="BANK_TRANSFER">{t('enum.paymentMethodKind.BANK_TRANSFER')}</option>
                <option value="CASH">{t('enum.paymentMethodKind.CASH')}</option>
                <option value="OTHER">{t('enum.paymentMethodKind.OTHER')}</option>
              </Select>
            </Field>
            <Field label={t('prod.displayOrder')}>{numIn(edit.sortOrder, (n) => setEdit({ ...edit, sortOrder: n }))}</Field>
            <Field label={t('set.customerInstructions')} className="sm:col-span-2" hint={t('set.eGMerchantCode')}><Textarea rows={3} value={edit.instructions ?? ''} onChange={(e) => setEdit({ ...edit, instructions: e.target.value })} /></Field>
            <div className="space-y-2 sm:col-span-2">
              <Checkbox label={t('set.paidOnDeliveryOrder')} checked={edit.payOnDelivery} onChange={(v) => setEdit({ ...edit, payOnDelivery: v })} />
              <Checkbox label={t('set.customerMustProvideA')} checked={edit.requiresReference} onChange={(v) => setEdit({ ...edit, requiresReference: v })} />
              <Checkbox label={t('ordersList.active')} checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} />
            </div>
          </div>
        </Modal>
      )}
    </Card>
  );
}

function Branches() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['branches'], queryFn: () => api.get('/admin/branches') });
  const [edit, setEdit] = useState<any>(null);
  const m = useMutation({
    mutationFn: (b: any) => (b.id ? api.put(`/admin/branches/${b.id}`, b) : api.post('/admin/branches', b)),
    onSuccess: () => { toast.success(t('set.branchSaved')); setEdit(null); qc.invalidateQueries({ queryKey: ['branches'] }); qc.invalidateQueries({ queryKey: ['public-config'] }); },
    onError: toast.error,
  });
  return (
    <Card>
      <CardHeader title={t('set.branchesDepots')} subtitle="Trips start from the truck's branch, or the default depot." actions={<Button size="sm" icon={Plus} onClick={() => setEdit({ name: '', address: '', latitude: null, longitude: null, phone: '', isDefault: !q.data?.branches.length, active: true })}>{t('set.addBranch')}</Button>} />
      {!q.data?.branches.length && <Alert tone="warning" className="m-4">{t('set.noDepotConfiguredTrips')}</Alert>}
      <ul className="divide-y divide-ink-100">
        {q.data?.branches.map((b: any) => (
          <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <span><span className="font-medium">{b.name}</span> {b.isDefault && <Badge tone="blue">{t('set.defaultDepot')}</Badge>} {!b.active && <Badge tone="gray">{t('fleet.inactive')}</Badge>}<span className="block text-xs text-ink-500">{b.address} · {Number(b.latitude).toFixed(5)}, {Number(b.longitude).toFixed(5)}</span></span>
            <Button size="xs" variant="secondary" onClick={() => setEdit({ ...b, latitude: Number(b.latitude), longitude: Number(b.longitude) })}>{t('common.edit')}</Button>
          </li>
        ))}
      </ul>
      {edit && (
        <Modal open size="lg" onClose={() => setEdit(null)} title={edit.id ? t('common.editName', { name: edit.name }) : t('set.newBranch')} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>{t('common.cancel')}</Button><Button disabled={edit.latitude == null} loading={m.isPending} onClick={() => m.mutate({ ...edit, phone: edit.phone || null })}>{t('inv.save')}</Button></>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('od.name')} required><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label={t('users.phone')}><Input value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
            <Field label={t('set.address')} required className="sm:col-span-2"><Input value={edit.address} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
            <div className="sm:col-span-2"><LocationPicker className="h-56" value={edit.latitude != null ? { lat: edit.latitude, lng: edit.longitude } : null} onChange={(p) => setEdit({ ...edit, latitude: p.lat, longitude: p.lng })} /></div>
            <Checkbox label={t('set.defaultDispatchDepot')} checked={edit.isDefault} onChange={(v) => setEdit({ ...edit, isDefault: v })} />
            <Checkbox label={t('ordersList.active')} checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} />
          </div>
        </Modal>
      )}
    </Card>
  );
}

function Templates() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['templates'], queryFn: () => api.get('/admin/notification-templates') });
  const out = useQuery({ queryKey: ['outbound'], queryFn: () => api.get('/admin/outbound-messages') });
  const [edit, setEdit] = useState<any>(null);
  const m = useMutation({ mutationFn: (t: any) => api.put('/admin/notification-templates', t), onSuccess: () => { toast.success(t('set.templateSaved')); setEdit(null); qc.invalidateQueries({ queryKey: ['templates'] }); }, onError: toast.error });
  if (!q.data) return <LoadingBlock />;
  const d = q.data;
  const find = (ev: string, ch: string) => d.templates.find((t: any) => t.event === ev && t.channel === ch);
  return (
    <div className="space-y-5">
      <Alert tone="info" title={t('set.channels')}>
        {t('set.inAppNotificationsAre')} <b>{d.providers.SMS}</b> · E-mail: <b>{d.providers.EMAIL}</b> · WhatsApp: <b>{d.providers.WHATSAPP}</b>. Messages for channels without a provider are recorded as “not configured” — they are never reported as sent. Placeholders: {'{{orderNumber}}'}, {'{{customerName}}'}, {'{{total}}'}, {'{{driverName}}'}, {'{{date}}'}, {'{{eta}}'}, {'{{reason}}'}…
      </Alert>
      <Card>
        <CardHeader title={t('set.messageTemplates')} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-[11px] text-ink-500 uppercase"><tr><th className="px-4 py-2 text-left">{t('set.event')}</th>{d.channels.map((c: string) => <th key={c} className="px-3 py-2 text-left">{c.replace('_', '-').toLowerCase()}</th>)}</tr></thead>
            <tbody>
              {d.events.map((ev: string) => (
                <tr key={ev} className="border-t border-ink-100">
                  <td className="px-4 py-2 text-xs font-medium">{ev.replace(/_/g, ' ').toLowerCase()}</td>
                  {d.channels.map((ch: string) => {
                    const t = find(ev, ch);
                    return (
                      <td key={ch} className="px-3 py-2">
                        <button className="text-xs text-brand hover:underline" onClick={() => setEdit(t ?? { event: ev, channel: ch, title: d.defaults[ev].title, body: d.defaults[ev].body, active: ch === 'IN_APP' })}>
                          {t ? (t.active ? t('set.custom') : t('set.off')) : ch === 'IN_APP' ? t('common.default') : t('set.notSet')}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card>
        <CardHeader
          title={t('set.outboundMessageLog')}
          subtitle={out.data?.emailConfigured ? 'E-mail sending is configured. Last 200 messages.' : 'E-mail sending is not configured on the server (EMAIL_PROVIDER / SMTP_URL). Last 200 messages.'}
          actions={<Button size="sm" variant="secondary" onClick={() => api.post('/admin/outbound-messages/retry').then((r: any) => { toast.success(`${r.requeued} message(s) queued again`); qc.invalidateQueries({ queryKey: ['outbound'] }); }).catch(toast.error)}>{t('set.retryFailed')}</Button>}
        />
        <ul className="scroll-thin max-h-80 divide-y divide-ink-100 overflow-y-auto text-xs">
          {out.data?.messages.map((x: any) => (
            <li key={x.id} className="px-4 py-2"><Badge tone={x.status === 'SENT' ? 'green' : x.status === 'FAILED' ? 'red' : 'gray'}>{x.status.replace('_', ' ').toLowerCase()}</Badge> <b>{x.channel}</b> → {/\.invalid$/.test(x.recipient) ? 'phone-only customer' : x.recipient}{x.error && <span className="text-red-700"> · {x.error}</span>} · {x.subject} · {fmtDateTime(x.createdAt)}</li>
          ))}
        </ul>
      </Card>
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={`${edit.event.replace(/_/g, ' ').toLowerCase()} · ${edit.channel}`} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>{t('common.cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate({ event: edit.event, channel: edit.channel, title: edit.title, body: edit.body, active: edit.active })}>{t('inv.save')}</Button></>}>
          <div className="space-y-3">
            <Field label={t('set.titleSubject')}><Input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
            <Field label={t('set.message')}><Textarea rows={4} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
            <Checkbox label={t('ordersList.active')} checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} />
          </div>
        </Modal>
      )}
    </div>
  );
}

const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const DAYS = () => DAY_KEYS.map((d) => [d, t(`days.${d}`)] as const);

export default function Settings() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>(can('settings.manage') ? 'company' : 'branches');
  const q = useQuery({ queryKey: ['admin-settings'], queryFn: () => api.get('/admin/settings'), enabled: can('settings.manage') });
  const logoRef = useRef<HTMLInputElement>(null);
  const uploadLogo = async (f: File) => {
    const fd = new FormData();
    fd.append('logo', f);
    try {
      await api.post('/admin/settings/branding/logo', fd);
      toast.success(t('set.logoUploaded'));
      qc.invalidateQueries({ queryKey: ['admin-settings'] });
      qc.invalidateQueries({ queryKey: ['public-config'] });
    } catch (e) {
      toast.error(e);
    }
  };
  const tabs: { value: Tab; label: string }[] = [
    ...(can('settings.manage')
      ? ([
          { value: 'company', label: t('set.company') },
          { value: 'branding', label: t('set.branding') },
          { value: 'fleet', label: t('set.truckCapacities') },
          { value: 'dispatch', label: t('set.dispatchGrouping') },
          { value: 'fees', label: t('set.deliveryFees') },
          { value: 'scheduling', label: t('set.hoursScheduling') },
          { value: 'orders', label: t('set.ordersInventory') },
          { value: 'payments', label: t('set.paymentMethods') },
        ] as const)
      : []),
    ...(can('branches.manage') ? [{ value: 'branches' as const, label: t('set.branches') }] : []),
    ...(can('settings.manage') ? [{ value: 'templates' as const, label: t('admin.nav.notifications') }] : []),
  ];
  if (can('settings.manage') && q.isLoading) return <LoadingBlock rows={8} />;
  if (q.error) return <ErrorState error={q.error} />;
  const s: AllSettings | undefined = q.data?.settings;

  return (
    <div className="max-w-5xl">
      <PageHeader title={t('admin.nav.settings')} subtitle={t('set.businessConfigurationNoCode')} />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'company' && s && (
        <Section k="company" initial={s.company} title={t('set.companyDetails')} subtitle={t('set.shownOnInvoicesThe')}>
          {(v, set) => (
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['name', t('set.tradingName')],
                  ['legalName', t('set.legalName')],
                  ['tin', t('set.companyTin')],
                  ['phone', t('set.customerSupportPhone')],
                  ['whatsapp', t('set.whatsappNumberForOrders')],
                  ['email', t('set.customerSupportEMail')],
                  ['website', t('set.website')],
                  ['address', t('set.address')],
                  ['supportHours', t('set.supportHoursText')],
                ] as const
              ).map(([k, l]) => (
                <Field key={k} label={l}><Input value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} /></Field>
              ))}
            </div>
          )}
        </Section>
      )}
      {tab === 'branding' && s && (
        <div className="space-y-5">
          <Alert tone="info">{t('set.useTheCompanyS')}</Alert>
          <Card>
            <CardHeader title={t('set.logo')} actions={<Button size="sm" icon={ImageUp} onClick={() => logoRef.current?.click()}>{t('set.uploadLogo')}</Button>} />
            <div className="p-4">{s.branding.logoPath ? <img src={s.branding.logoPath} alt={t('set.companyLogo')} className="h-14" /> : <p className="text-sm text-ink-500">{t('set.noLogoUploaded')}</p>}</div>
            <input ref={logoRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadLogo(f); e.target.value = ''; }} />
          </Card>
          <Section k="branding" initial={s.branding} title={t('set.colours')}>
            {(v, set) => (
              <div className="grid gap-4 sm:grid-cols-2">
                {(['primaryColor', 'accentColor'] as const).map((k) => (
                  <Field key={k} label={k === 'primaryColor' ? t('set.primaryColour') : t('set.accentColour')}>
                    <div className="flex gap-2"><input type="color" aria-label={k} value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} className="h-9 w-12 rounded border border-ink-200" /><Input value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} /></div>
                  </Field>
                ))}
              </div>
            )}
          </Section>
        </div>
      )}
      {tab === 'fleet' && s && (
        <Section k="truckCapacities" initial={s.truckCapacities} title={t('set.truckCapacityCategories')} subtitle={t('set.trucksMustBelongTo')}>
          {(v, set) => (
            <div className="space-y-2">
              {v.map((c, i) => (
                <div key={i} className="flex items-end gap-2">
                  <Field label={i === 0 ? t('set.label') : undefined} className="flex-1"><Input value={c.label} onChange={(e) => set(v.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></Field>
                  <Field label={i === 0 ? t('set.capacityKg') : undefined} className="w-40">{numIn(c.capacityKg, (n) => set(v.map((x, j) => (j === i ? { ...x, capacityKg: n } : x))))}</Field>
                  <IconButton icon={Trash2} label={t('common.remove')} onClick={() => set(v.filter((_, j) => j !== i))} />
                </div>
              ))}
              <Button size="sm" variant="secondary" icon={Plus} onClick={() => set([...v, { label: '', capacityKg: 0 }])}>{t('prod.addCategory')}</Button>
            </div>
          )}
        </Section>
      )}
      {tab === 'dispatch' && s && (
        <Section k="dispatch" initial={s.dispatch} title={t('set.groupingRoutePlanning')} subtitle={`Road routing provider: ${q.data.routingProvider === 'osrm' ? 'OSRM' : 'none configured (straight-line estimates)'}`}>
          {(v, set) => (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('set.proximityThresholdKm')} hint={t('set.maxDistanceBetweenOrders')}>{numIn(v.proximityKm, (n) => set({ ...v, proximityKm: n }), 0.1)}</Field>
              <Field label={t('set.maximumStopsPerGroup')}>{numIn(v.maxStopsPerGroup, (n) => set({ ...v, maxStopsPerGroup: n }))}</Field>
              <Field label={t('set.loadingLimitOfRated')} hint={t('set.eG95Keeps')}>{numIn(v.loadingLimitPercent, (n) => set({ ...v, loadingLimitPercent: n }))}</Field>
              <Field label={t('set.averageRoadSpeedKm')} hint={t('set.usedForArrivalEstimates')}>{numIn(v.averageSpeedKmh, (n) => set({ ...v, averageSpeedKmh: n }))}</Field>
              <Field label={t('set.minutesPerStop')}>{numIn(v.serviceMinutesPerStop, (n) => set({ ...v, serviceMinutesPerStop: n }))}</Field>
              <Field label={t('set.defaultDepartureTime')}><Input type="time" value={v.defaultDepartureTime} onChange={(e) => set({ ...v, defaultDepartureTime: e.target.value })} /></Field>
              <div className="space-y-2 sm:col-span-2">
                <Checkbox label={t('set.onlyGroupOrdersWith')} checked={v.requireSameDate} onChange={(x) => set({ ...v, requireSameDate: x })} />
                <Checkbox label={t('set.onlyGroupOrdersWhose')} checked={v.requireTimeWindowOverlap} onChange={(x) => set({ ...v, requireTimeWindowOverlap: x })} />
                <Checkbox label={t('set.useRoadRoutingWhen')} checked={v.useRoadRouting} onChange={(x) => set({ ...v, useRoadRouting: x })} />
              </div>
            </div>
          )}
        </Section>
      )}
      {tab === 'fees' && s && (
        <Section k="deliveryFees" initial={s.deliveryFees} title={t('set.deliveryFees')}>
          {(v, set) => (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('set.feeModel')}>
                <Select value={v.mode} onChange={(e) => set({ ...v, mode: e.target.value as typeof v.mode })}>
                  <option value="NONE">{t('set.noDeliveryFee')}</option>
                  <option value="FLAT">{t('set.flatFeePerOrder')}</option>
                  <option value="PER_KM">{t('set.perKmFromThe')}</option>
                </Select>
              </Field>
              {v.mode === 'FLAT' && <Field label={t('set.flatFeeRwf')}><Input value={v.flatFee} onChange={(e) => set({ ...v, flatFee: e.target.value })} /></Field>}
              {v.mode === 'PER_KM' && (
                <>
                  <Field label={t('set.feePerKmRwf')}><Input value={v.perKmFee} onChange={(e) => set({ ...v, perKmFee: e.target.value })} /></Field>
                  <Field label={t('set.minimumFeeRwf')}><Input value={v.minimumFee} onChange={(e) => set({ ...v, minimumFee: e.target.value })} /></Field>
                </>
              )}
              {v.mode !== 'NONE' && <Field label={t('set.freeDeliveryFromOrder')} hint={t('set.leaveEmptyToAlways')}><Input value={v.freeAboveAmount ?? ''} onChange={(e) => set({ ...v, freeAboveAmount: e.target.value || null })} /></Field>}
            </div>
          )}
        </Section>
      )}
      {tab === 'scheduling' && s && (
        <Section k="scheduling" initial={s.scheduling} title={t('set.businessHoursDeliveryScheduling')}>
          {(v, set) => (
            <div className="space-y-5">
              <div className="space-y-2">
                {DAYS().map(([k, l]) => (
                  <div key={k} className="grid grid-cols-[110px_1fr_1fr_auto] items-center gap-2 text-sm">
                    <span>{l}</span>
                    <Input type="time" disabled={v.businessHours[k].closed} value={v.businessHours[k].open} onChange={(e) => set({ ...v, businessHours: { ...v.businessHours, [k]: { ...v.businessHours[k], open: e.target.value } } })} />
                    <Input type="time" disabled={v.businessHours[k].closed} value={v.businessHours[k].close} onChange={(e) => set({ ...v, businessHours: { ...v.businessHours, [k]: { ...v.businessHours[k], close: e.target.value } } })} />
                    <Checkbox label={t('ao.qClosed')} checked={v.businessHours[k].closed} onChange={(x) => set({ ...v, businessHours: { ...v.businessHours, [k]: { ...v.businessHours[k], closed: x } } })} />
                  </div>
                ))}
              </div>
              <div>
                <p className="mb-2 text-sm font-medium">{t('set.deliveryTimeWindowsOffered')}</p>
                {v.deliveryWindows.map((w, i) => (
                  <div key={i} className="mb-2 flex items-center gap-2">
                    <Input type="time" className="w-36" value={w.start} onChange={(e) => set({ ...v, deliveryWindows: v.deliveryWindows.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} />
                    <span>–</span>
                    <Input type="time" className="w-36" value={w.end} onChange={(e) => set({ ...v, deliveryWindows: v.deliveryWindows.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} />
                    <IconButton icon={Trash2} label={t('set.removeWindow')} onClick={() => set({ ...v, deliveryWindows: v.deliveryWindows.filter((_, j) => j !== i) })} />
                  </div>
                ))}
                <Button size="sm" variant="secondary" icon={Plus} onClick={() => set({ ...v, deliveryWindows: [...v.deliveryWindows, { start: '08:00', end: '10:00' }] })}>{t('set.addWindow')}</Button>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('set.minimumNoticeForSame')}>{numIn(v.minLeadTimeHours, (n) => set({ ...v, minLeadTimeHours: n }))}</Field>
                <Field label={t('set.howFarAheadCustomers')}>{numIn(v.maxDaysAhead, (n) => set({ ...v, maxDaysAhead: n }))}</Field>
              </div>
            </div>
          )}
        </Section>
      )}
      {tab === 'orders' && s && (
        <div className="space-y-5">
          <Section k="orders" initial={s.orders} title={t('set.orderRules')}>
            {(v, set) => (
              <div className="space-y-3">
                <Checkbox label={t('set.ordersMustBeFully')} description={t('set.payOnDeliveryMethods')} checked={v.requirePaymentBeforeDispatch} onChange={(x) => set({ ...v, requirePaymentBeforeDispatch: x })} />
                <Checkbox label={t('set.customersMustBeVerified')} checked={v.requireVerifiedCustomer} onChange={(x) => set({ ...v, requireVerifiedCustomer: x })} />
                <Checkbox label={t('set.newOrdersGoStraight')} checked={v.autoMoveToReview} onChange={(x) => set({ ...v, autoMoveToReview: x })} />
                <Field label={t('set.maximumQuantityPerProduct')} className="max-w-xs">{numIn(v.maxQuantityPerLine, (n) => set({ ...v, maxQuantityPerLine: n }))}</Field>
              </div>
            )}
          </Section>
          <Section k="inventory" initial={s.inventory} title={t('admin.nav.inventory')}>
            {(v, set) => <Field label={t('set.defaultLowStockThreshold')} className="max-w-xs">{numIn(v.defaultLowStockThreshold, (n) => set({ ...v, defaultLowStockThreshold: n }))}</Field>}
          </Section>
        </div>
      )}
      {tab === 'payments' && <PaymentMethods />}
      {tab === 'branches' && <Branches />}
      {tab === 'templates' && <Templates />}
    </div>
  );
}
