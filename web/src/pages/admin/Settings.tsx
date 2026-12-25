import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImageUp, Plus, Save, Trash2 } from 'lucide-react';
import { PAYMENT_METHOD_KIND_LABELS, type AllSettings, type PaymentMethodKind, type SettingsKey } from '@jgo/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime } from '../../lib/format';
import { LocationPicker } from '../../components/MapView';
import { Alert, Badge, Button, Card, CardHeader, Checkbox, ErrorState, Field, IconButton, Input, LoadingBlock, Modal, PageHeader, Select, Tabs, Textarea, useToast } from '../../components/ui';
import { t } from '../../lib/i18n';

/** Names of the notification events and channels shown on the templates tab. */
const EVENT_LABELS: Record<string, string> = {
  ORDER_RECEIVED: 'Order received',
  ORDER_ACCEPTED: 'Order accepted',
  ORDER_CANCELLED: 'Order cancelled',
  PAYMENT_CONFIRMED: 'Payment confirmed',
  PAYMENT_FAILED: 'Payment not accepted',
  ORDER_READY: 'Order ready at the store',
  ORDER_ON_THE_WAY: 'Order on the way',
  ORDER_DELIVERED: 'Order delivered',
  PROBLEM_RESOLVED: 'Problem resolved',
  ORDER_REDELIVERY: 'Delivery again',
  STAFF_NEW_ORDER: 'Staff: new order',
  STAFF_PAYMENT_TO_CHECK: 'Staff: payment to check',
  STAFF_READY_FOR_HANDOVER: 'Staff: trip ready to hand over',
  STAFF_ORDER_TO_PLAN: 'Staff: order to put on a trip',
  STAFF_PROBLEM_REPORTED: 'Staff: problem reported',
  STAFF_LOW_STOCK: 'Staff: low stock',
};
const MESSAGE_STATUS_LABELS: Record<string, string> = { QUEUED: 'Waiting to send', SENT: 'Sent', FAILED: 'Failed', SKIPPED: 'Skipped', NOT_CONFIGURED: 'Not set up' };
const CHANNEL_LABELS: Record<string, string> = { IN_APP: 'In the app', SMS: 'SMS', EMAIL: 'E-mail', WHATSAPP: 'WhatsApp' };

type Tab = 'company' | 'branding' | 'ways' | 'fees' | 'scheduling' | 'orders' | 'payments' | 'branches' | 'templates';

function useSaveSection() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ key, value }: { key: SettingsKey; value: unknown }) => api.put(`/admin/settings/${key}`, value as Record<string, unknown>),
    onSuccess: () => {
      toast.success(t('Settings saved'));
      qc.invalidateQueries({ queryKey: ['admin-settings'] });
      qc.invalidateQueries({ queryKey: ['public-config'] });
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
      <CardHeader title={title} subtitle={subtitle} actions={<Button size="sm" icon={Save} loading={save.isPending} onClick={() => save.mutate({ key: k, value: v })}>{t('Save')}</Button>} />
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
    onSuccess: () => { toast.success(t('Payment method saved')); setEdit(null); qc.invalidateQueries({ queryKey: ['payment-methods-admin'] }); qc.invalidateQueries({ queryKey: ['payment-methods'] }); },
    onError: toast.error,
  });
  return (
    <Card>
      <CardHeader title={t('Payment methods')} subtitle={t('Methods customers can choose at checkout. Add your MoMo merchant code or bank account to the instructions so customers know how to pay. Finance confirms every payment before the store hands an order to a driver.')} actions={<Button size="sm" icon={Plus} onClick={() => setEdit({ code: '', name: '', kind: 'MOBILE_MONEY', instructions: '', payOnDelivery: false, requiresReference: true, active: true, sortOrder: 9 })}>{t('Add method')}</Button>} />
      <ul className="divide-y divide-ink-100">
        {q.data?.methods.map((x: any) => (
          <li key={x.id} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
            <div>
              <p className="font-medium">{t(x.name)} {!x.active && <Badge tone="gray">{t('Disabled')}</Badge>}</p>
              <p className="text-xs text-ink-500">{t(PAYMENT_METHOD_KIND_LABELS[x.kind as PaymentMethodKind] ?? x.kind)} · {x.requiresReference ? t('transaction reference required') : t('no reference needed')}</p>
              {x.instructions ? <p className="mt-1 text-xs whitespace-pre-line text-ink-600">{x.instructions}</p> : <p className="mt-1 text-xs text-amber-700">{t('No payment instructions yet.')}</p>}
            </div>
            <Button size="xs" variant="secondary" onClick={() => setEdit(x)}>{t('Edit')}</Button>
          </li>
        ))}
      </ul>
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? t('Edit {name}', { name: edit.name }) : t('New payment method')} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>{t('Cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate({ ...edit, instructions: edit.instructions || null })}>{t('Save')}</Button></>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Name')} required><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label={t('Code')} required><Input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></Field>
            <Field label={t('Type')}>
              <Select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>
                <option value="MOBILE_MONEY">{t('Mobile Money')}</option>
                <option value="BANK_TRANSFER">{t('Bank transfer')}</option>
                <option value="CASH">{t('Cash')}</option>
                <option value="OTHER">{t('Other')}</option>
              </Select>
            </Field>
            <Field label={t('Display order')}>{numIn(edit.sortOrder, (n) => setEdit({ ...edit, sortOrder: n }))}</Field>
            <Field label={t('Customer instructions')} className="sm:col-span-2" hint={t('e.g. merchant code, bank account, who to pay')}><Textarea rows={3} value={edit.instructions ?? ''} onChange={(e) => setEdit({ ...edit, instructions: e.target.value })} /></Field>
            <div className="space-y-2 sm:col-span-2">
              <Checkbox label={t('Customer must provide a transaction reference')} checked={edit.requiresReference} onChange={(v) => setEdit({ ...edit, requiresReference: v })} />
              <Checkbox label={t('Active')} checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} />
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
    onSuccess: () => { toast.success(t('Branch saved')); setEdit(null); qc.invalidateQueries({ queryKey: ['branches'] }); qc.invalidateQueries({ queryKey: ['public-config'] }); },
    onError: toast.error,
  });
  return (
    <Card>
      <CardHeader title={t('Branches & depots')} subtitle={t('The company\'s offices and stores.')} actions={<Button size="sm" icon={Plus} onClick={() => setEdit({ name: '', address: '', latitude: null, longitude: null, phone: '', isDefault: !q.data?.branches.length, active: true })}>{t('Add branch')}</Button>} />
      {!q.data?.branches.length && <Alert tone="warning" className="m-4">{t('No depot configured — trips cannot be planned until a default depot is added.')}</Alert>}
      <ul className="divide-y divide-ink-100">
        {q.data?.branches.map((b: any) => (
          <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <span><span className="font-medium">{b.name}</span> {b.isDefault && <Badge tone="blue">{t('Default depot')}</Badge>} {!b.active && <Badge tone="gray">{t('Inactive')}</Badge>}<span className="block text-xs text-ink-500">{b.address} · {Number(b.latitude).toFixed(5)}, {Number(b.longitude).toFixed(5)}</span></span>
            <Button size="xs" variant="secondary" onClick={() => setEdit({ ...b, latitude: Number(b.latitude), longitude: Number(b.longitude) })}>{t('Edit')}</Button>
          </li>
        ))}
      </ul>
      {edit && (
        <Modal open size="lg" onClose={() => setEdit(null)} title={edit.id ? t('Edit {name}', { name: edit.name }) : t('New branch')} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>{t('Cancel')}</Button><Button disabled={edit.latitude == null} loading={m.isPending} onClick={() => m.mutate({ ...edit, phone: edit.phone || null })}>{t('Save')}</Button></>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Name')} required><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label={t('Phone')}><Input value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
            <Field label={t('Address')} required className="sm:col-span-2"><Input value={edit.address} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
            <div className="sm:col-span-2"><LocationPicker className="h-56" value={edit.latitude != null ? { lat: edit.latitude, lng: edit.longitude } : null} onChange={(p) => setEdit({ ...edit, latitude: p.lat, longitude: p.lng })} /></div>
            <Checkbox label={t('Main store')} checked={edit.isDefault} onChange={(v) => setEdit({ ...edit, isDefault: v })} />
            <Checkbox label={t('Active')} checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} />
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
  const m = useMutation({ mutationFn: (item: any) => api.put('/admin/notification-templates', item), onSuccess: () => { toast.success(t('Template saved')); setEdit(null); qc.invalidateQueries({ queryKey: ['templates'] }); }, onError: toast.error });
  if (!q.data) return <LoadingBlock />;
  const d = q.data;
  const find = (ev: string, ch: string) => d.templates.find((item: any) => item.event === ev && item.channel === ch);
  return (
    <div className="space-y-5">
      <Alert tone="info" title={t('Channels')}>
        {t('In-app notifications are active. SMS: {sms} · E-mail: {email} · WhatsApp: {whatsapp}. Messages for channels without a provider are recorded as “not configured” and are never reported as sent.', { sms: d.providers.SMS, email: d.providers.EMAIL, whatsapp: d.providers.WHATSAPP })}{' '}
        <span className="text-xs">{t('Placeholders')}: {'{{orderNumber}}, {{customerName}}, {{total}}, {{driverName}}, {{reason}}…'}</span>
      </Alert>
      <Card>
        <CardHeader title={t('Message templates')} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-[11px] text-ink-500 uppercase"><tr><th className="px-4 py-2 text-left">{t('Event')}</th>{d.channels.map((c: string) => <th key={c} className="px-3 py-2 text-left">{t(CHANNEL_LABELS[c] ?? c)}</th>)}</tr></thead>
            <tbody>
              {d.events.map((ev: string) => (
                <tr key={ev} className="border-t border-ink-100">
                  <td className="px-4 py-2 text-xs font-medium">{t(EVENT_LABELS[ev] ?? ev)}</td>
                  {d.channels.map((ch: string) => {
                    const item = find(ev, ch);
                    return (
                      <td key={ch} className="px-3 py-2">
                        <button className="text-xs text-brand hover:underline" onClick={() => setEdit(item ?? { event: ev, channel: ch, title: d.defaults[ev].title, body: d.defaults[ev].body, active: ch === 'IN_APP' })}>
                          {item ? (item.active ? t('Custom') : t('Off')) : ch === 'IN_APP' ? t('Default') : t('Not set')}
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
          title={t('Outbound message log')}
          subtitle={out.data?.emailConfigured ? t('E-mail sending is configured. Last 200 messages.') : t('E-mail sending is not configured on the server (EMAIL_PROVIDER / SMTP_URL). Last 200 messages.')}
          actions={<Button size="sm" variant="secondary" onClick={() => api.post('/admin/outbound-messages/retry').then((r: any) => { toast.success(t('{n} message(s) queued again', { n: r.requeued })); qc.invalidateQueries({ queryKey: ['outbound'] }); }).catch(toast.error)}>{t('Retry failed')}</Button>}
        />
        <ul className="scroll-thin max-h-80 divide-y divide-ink-100 overflow-y-auto text-xs">
          {out.data?.messages.map((x: any) => (
            <li key={x.id} className="px-4 py-2"><Badge tone={x.status === 'SENT' ? 'green' : x.status === 'FAILED' ? 'red' : 'gray'}>{t(MESSAGE_STATUS_LABELS[x.status] ?? x.status)}</Badge> <b>{t(CHANNEL_LABELS[x.channel] ?? x.channel)}</b> → {/\.invalid$/.test(x.recipient) ? t('phone-only customer') : x.recipient}{x.error && <span className="text-red-700"> · {x.error}</span>} · {x.subject} · {fmtDateTime(x.createdAt)}</li>
          ))}
        </ul>
      </Card>
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={`${t(EVENT_LABELS[edit.event] ?? edit.event)} · ${t(CHANNEL_LABELS[edit.channel] ?? edit.channel)}`} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>{t('Cancel')}</Button><Button loading={m.isPending} onClick={() => m.mutate({ event: edit.event, channel: edit.channel, title: edit.title, body: edit.body, active: edit.active })}>{t('Save')}</Button></>}>
          <div className="space-y-3">
            <Field label={t('Title / subject')}><Input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
            <Field label={t('Message')}><Textarea rows={4} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
            <Checkbox label={t('Active')} checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} />
          </div>
        </Modal>
      )}
    </div>
  );
}

const DAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']] as const;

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
      toast.success(t('Logo uploaded'));
      qc.invalidateQueries({ queryKey: ['admin-settings'] });
      qc.invalidateQueries({ queryKey: ['public-config'] });
    } catch (e) {
      toast.error(e);
    }
  };
  const tabs: { value: Tab; label: string }[] = [
    ...(can('settings.manage')
      ? ([
          { value: 'company', label: t('Company') },
          { value: 'branding', label: t('Branding') },
          { value: 'ways', label: t('Delivery ways') },
          { value: 'fees', label: t('Delivery fees') },
          { value: 'scheduling', label: t('Hours & scheduling') },
          { value: 'orders', label: t('Orders & inventory') },
          { value: 'payments', label: t('Payment methods') },
        ] as const)
      : []),
    ...(can('branches.manage') ? [{ value: 'branches' as const, label: t('Branches') }] : []),
    ...(can('settings.manage') ? [{ value: 'templates' as const, label: t('Notifications') }] : []),
  ];
  if (can('settings.manage') && q.isLoading) return <LoadingBlock rows={8} />;
  if (q.error) return <ErrorState error={q.error} />;
  const s: AllSettings | undefined = q.data?.settings;

  return (
    <div className="max-w-5xl">
      <PageHeader title={t('Settings')} subtitle={t('Business configuration — no code changes needed. Every change is recorded in the audit log.')} />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'company' && s && (
        <Section k="company" initial={s.company} title={t('Company details')} subtitle={t('Shown on invoices, the customer portal and exports.')}>
          {(v, set) => (
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['name', 'Trading name'],
                  ['legalName', 'Legal name'],
                  ['tin', 'Company TIN'],
                  ['phone', 'Customer support phone'],
                  ['whatsapp', 'WhatsApp number for orders'],
                  ['email', 'Customer support e-mail'],
                  ['website', 'Website'],
                  ['address', 'Address'],
                  ['supportHours', 'Support hours (text)'],
                ] as const
              ).map(([k, l]) => (
                <Field key={k} label={t(l)} hint={k === 'whatsapp' ? t('Customers send their orders to this number. Leave empty to use the phone number.') : undefined}><Input value={v[k] ?? ''} onChange={(e) => set({ ...v, [k]: e.target.value })} /></Field>
              ))}
            </div>
          )}
        </Section>
      )}
      {tab === 'branding' && s && (
        <div className="space-y-5">
          <Alert tone="info">{t('Use the company\'s official logo and colours. Nothing here is invented — until a logo is uploaded the company name is shown as text.')}</Alert>
          <Card>
            <CardHeader title={t('Logo')} actions={<Button size="sm" icon={ImageUp} onClick={() => logoRef.current?.click()}>{t('Upload logo')}</Button>} />
            <div className="p-4">{s.branding.logoPath ? <img src={s.branding.logoPath} alt={t('Company logo')} className="h-14" /> : <p className="text-sm text-ink-500">{t('No logo uploaded.')}</p>}</div>
            <input ref={logoRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadLogo(f); e.target.value = ''; }} />
          </Card>
          <Section k="branding" initial={s.branding} title={t('Colours')}>
            {(v, set) => (
              <div className="grid gap-4 sm:grid-cols-2">
                {(['primaryColor', 'accentColor'] as const).map((k) => (
                  <Field key={k} label={k === 'primaryColor' ? t('Primary colour') : t('Accent colour')}>
                    <div className="flex gap-2"><input type="color" aria-label={k} value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} className="h-9 w-12 rounded border border-ink-200" /><Input value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} /></div>
                  </Field>
                ))}
              </div>
            )}
          </Section>
        </div>
      )}
      {tab === 'ways' && s && (
        <Section
          k="deliveryWays"
          initial={s.deliveryWays}
          title={t('Delivery ways')}
          subtitle={t('How orders travel. Sales picks one of these when accepting an order; the store uses the minimum and maximum to know when a load is ready.')}
        >
          {(v, set) => (
            <div className="space-y-3">
              {v.map((w, i) => (
                <div key={w.code} className="rounded-xl border border-ink-200 p-3">
                  <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr_1fr_1fr]">
                    <Field label={t('Name')}><Input value={w.label} onChange={(e) => set(v.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></Field>
                    <Field label={t('Serves')}>
                      <Select value={w.area} onChange={(e) => set(v.map((x, j) => (j === i ? { ...x, area: e.target.value as typeof w.area } : x)))}>
                        <option value="KIGALI">{t('Kigali only')}</option>
                        <option value="OUTSIDE">{t('Outside Kigali only')}</option>
                      </Select>
                    </Field>
                    <Field label={t('Minimum load (kg)')}>{numIn(w.minKg, (n) => set(v.map((x, j) => (j === i ? { ...x, minKg: n } : x))))}</Field>
                    <Field label={t('Maximum per trip (kg)')}>{numIn(w.maxKg, (n) => set(v.map((x, j) => (j === i ? { ...x, maxKg: n } : x))))}</Field>
                  </div>
                  <div className="mt-2">
                    <Checkbox label={t('In use')} description={t('Turn off a delivery way the company isn\'t running for now.')} checked={w.active} onChange={(x) => set(v.map((y, j) => (j === i ? { ...y, active: x } : y)))} />
                  </div>
                </div>
              ))}
              <p className="text-xs text-ink-500">{t('A load under the minimum waits for more orders unless Sales decides to send it as a special case. A load over the maximum is recorded as several trips.')}</p>
            </div>
          )}
        </Section>
      )}
      {tab === 'fees' && s && (
        <Section k="deliveryFees" initial={s.deliveryFees} title={t('Delivery fees')}>
          {(v, set) => (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Fee model')}>
                <Select value={v.mode} onChange={(e) => set({ ...v, mode: e.target.value as typeof v.mode })}>
                  <option value="NONE">{t('No delivery fee')}</option>
                  <option value="FLAT">{t('Flat fee per order')}</option>
                  <option value="PER_KM">{t('Per km from the depot (straight-line)')}</option>
                </Select>
              </Field>
              {v.mode === 'FLAT' && <Field label={t('Flat fee (RWF)')}><Input value={v.flatFee} onChange={(e) => set({ ...v, flatFee: e.target.value })} /></Field>}
              {v.mode === 'PER_KM' && (
                <>
                  <Field label={t('Fee per km (RWF)')}><Input value={v.perKmFee} onChange={(e) => set({ ...v, perKmFee: e.target.value })} /></Field>
                  <Field label={t('Minimum fee (RWF)')}><Input value={v.minimumFee} onChange={(e) => set({ ...v, minimumFee: e.target.value })} /></Field>
                </>
              )}
              {v.mode !== 'NONE' && <Field label={t('Free delivery from order subtotal (RWF)')} hint={t('Leave empty to always charge')}><Input value={v.freeAboveAmount ?? ''} onChange={(e) => set({ ...v, freeAboveAmount: e.target.value || null })} /></Field>}
            </div>
          )}
        </Section>
      )}
      {tab === 'scheduling' && s && (
        <Section k="scheduling" initial={s.scheduling} title={t('Business hours & delivery scheduling')}>
          {(v, set) => (
            <div className="space-y-5">
              <div className="space-y-2">
                {DAYS.map(([k, l]) => (
                  <div key={k} className="grid grid-cols-[110px_1fr_1fr_auto] items-center gap-2 text-sm">
                    <span>{t(l)}</span>
                    <Input type="time" disabled={v.businessHours[k].closed} value={v.businessHours[k].open} onChange={(e) => set({ ...v, businessHours: { ...v.businessHours, [k]: { ...v.businessHours[k], open: e.target.value } } })} />
                    <Input type="time" disabled={v.businessHours[k].closed} value={v.businessHours[k].close} onChange={(e) => set({ ...v, businessHours: { ...v.businessHours, [k]: { ...v.businessHours[k], close: e.target.value } } })} />
                    <Checkbox label={t('Closed')} checked={v.businessHours[k].closed} onChange={(x) => set({ ...v, businessHours: { ...v.businessHours, [k]: { ...v.businessHours[k], closed: x } } })} />
                  </div>
                ))}
              </div>
              <div>
                <p className="mb-2 text-sm font-medium">{t('Delivery time windows offered to customers')}</p>
                {v.deliveryWindows.map((w, i) => (
                  <div key={i} className="mb-2 flex items-center gap-2">
                    <Input type="time" className="w-36" value={w.start} onChange={(e) => set({ ...v, deliveryWindows: v.deliveryWindows.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} />
                    <span>–</span>
                    <Input type="time" className="w-36" value={w.end} onChange={(e) => set({ ...v, deliveryWindows: v.deliveryWindows.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} />
                    <IconButton icon={Trash2} label={t('Remove window')} onClick={() => set({ ...v, deliveryWindows: v.deliveryWindows.filter((_, j) => j !== i) })} />
                  </div>
                ))}
                <Button size="sm" variant="secondary" icon={Plus} onClick={() => set({ ...v, deliveryWindows: [...v.deliveryWindows, { start: '08:00', end: '10:00' }] })}>{t('Add window')}</Button>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('Minimum notice for same-day delivery (hours)')}>{numIn(v.minLeadTimeHours, (n) => set({ ...v, minLeadTimeHours: n }))}</Field>
                <Field label={t('How far ahead customers can book (days)')}>{numIn(v.maxDaysAhead, (n) => set({ ...v, maxDaysAhead: n }))}</Field>
              </div>
            </div>
          )}
        </Section>
      )}
      {tab === 'orders' && s && (
        <div className="space-y-5">
          <Section k="orders" initial={s.orders} title={t('Order rules')}>
            {(v, set) => (
              <div className="space-y-3">
                <Checkbox label={t('Customers must be verified before they can order')} checked={v.requireVerifiedCustomer} onChange={(x) => set({ ...v, requireVerifiedCustomer: x })} />
                <Field label={t('Maximum quantity per product per order')} className="max-w-xs">{numIn(v.maxQuantityPerLine, (n) => set({ ...v, maxQuantityPerLine: n }))}</Field>
              </div>
            )}
          </Section>
          <Section k="inventory" initial={s.inventory} title={t('Inventory')}>
            {(v, set) => <Field label={t('Default low-stock threshold (cylinders)')} className="max-w-xs">{numIn(v.defaultLowStockThreshold, (n) => set({ ...v, defaultLowStockThreshold: n }))}</Field>}
          </Section>
        </div>
      )}
      {tab === 'payments' && <PaymentMethods />}
      {tab === 'branches' && <Branches />}
      {tab === 'templates' && <Templates />}
    </div>
  );
}
