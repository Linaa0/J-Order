import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImageUp, Plus, Save, Trash2 } from 'lucide-react';
import type { AllSettings, SettingsKey } from '@jgo/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDateTime } from '../../lib/format';
import { LocationPicker } from '../../components/MapView';
import { Alert, Badge, Button, Card, CardHeader, Checkbox, ErrorState, Field, IconButton, Input, LoadingBlock, Modal, PageHeader, Select, Tabs, Textarea, useToast } from '../../components/ui';

type Tab = 'company' | 'branding' | 'fleet' | 'dispatch' | 'fees' | 'scheduling' | 'orders' | 'payments' | 'branches' | 'templates';

function useSaveSection() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ key, value }: { key: SettingsKey; value: unknown }) => api.put(`/admin/settings/${key}`, value as Record<string, unknown>),
    onSuccess: () => {
      toast.success('Settings saved');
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
      <CardHeader title={title} subtitle={subtitle} actions={<Button size="sm" icon={Save} loading={save.isPending} onClick={() => save.mutate({ key: k, value: v })}>Save</Button>} />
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
    onSuccess: () => { toast.success('Payment method saved'); setEdit(null); qc.invalidateQueries({ queryKey: ['payment-methods-admin'] }); qc.invalidateQueries({ queryKey: ['payment-methods'] }); },
    onError: toast.error,
  });
  return (
    <Card>
      <CardHeader title="Payment methods" subtitle="Methods customers can choose at checkout. No provider integration is active — add merchant codes / account numbers to the instructions so customers know how to pay." actions={<Button size="sm" icon={Plus} onClick={() => setEdit({ code: '', name: '', kind: 'MOBILE_MONEY', instructions: '', payOnDelivery: false, requiresReference: true, active: true, sortOrder: 9 })}>Add method</Button>} />
      <ul className="divide-y divide-ink-100">
        {q.data?.methods.map((x: any) => (
          <li key={x.id} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
            <div>
              <p className="font-medium">{x.name} {!x.active && <Badge tone="gray">Disabled</Badge>} {x.payOnDelivery && <Badge tone="blue">Pay on delivery</Badge>}</p>
              <p className="text-xs text-ink-500">{x.kind.replace('_', ' ').toLowerCase()} · {x.requiresReference ? 'transaction reference required' : 'no reference needed'}</p>
              {x.instructions ? <p className="mt-1 text-xs whitespace-pre-line text-ink-600">{x.instructions}</p> : <p className="mt-1 text-xs text-amber-700">No payment instructions yet.</p>}
            </div>
            <Button size="xs" variant="secondary" onClick={() => setEdit(x)}>Edit</Button>
          </li>
        ))}
      </ul>
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? `Edit ${edit.name}` : 'New payment method'} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate({ ...edit, instructions: edit.instructions || null })}>Save</Button></>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" required><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Code" required><Input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></Field>
            <Field label="Type">
              <Select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>
                <option value="MOBILE_MONEY">Mobile Money</option>
                <option value="BANK_TRANSFER">Bank transfer</option>
                <option value="CASH">Cash</option>
                <option value="OTHER">Other</option>
              </Select>
            </Field>
            <Field label="Display order">{numIn(edit.sortOrder, (n) => setEdit({ ...edit, sortOrder: n }))}</Field>
            <Field label="Customer instructions" className="sm:col-span-2" hint="e.g. merchant code, bank account, who to pay"><Textarea rows={3} value={edit.instructions ?? ''} onChange={(e) => setEdit({ ...edit, instructions: e.target.value })} /></Field>
            <div className="space-y-2 sm:col-span-2">
              <Checkbox label="Paid on delivery (order can be dispatched before payment)" checked={edit.payOnDelivery} onChange={(v) => setEdit({ ...edit, payOnDelivery: v })} />
              <Checkbox label="Customer must provide a transaction reference" checked={edit.requiresReference} onChange={(v) => setEdit({ ...edit, requiresReference: v })} />
              <Checkbox label="Active" checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} />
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
    onSuccess: () => { toast.success('Branch saved'); setEdit(null); qc.invalidateQueries({ queryKey: ['branches'] }); qc.invalidateQueries({ queryKey: ['public-config'] }); },
    onError: toast.error,
  });
  return (
    <Card>
      <CardHeader title="Branches & depots" subtitle="Trips start from the truck's branch, or the default depot." actions={<Button size="sm" icon={Plus} onClick={() => setEdit({ name: '', address: '', latitude: null, longitude: null, phone: '', isDefault: !q.data?.branches.length, active: true })}>Add branch</Button>} />
      {!q.data?.branches.length && <Alert tone="warning" className="m-4">No depot configured — trips cannot be planned until a default depot is added.</Alert>}
      <ul className="divide-y divide-ink-100">
        {q.data?.branches.map((b: any) => (
          <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <span><span className="font-medium">{b.name}</span> {b.isDefault && <Badge tone="blue">Default depot</Badge>} {!b.active && <Badge tone="gray">Inactive</Badge>}<span className="block text-xs text-ink-500">{b.address} · {Number(b.latitude).toFixed(5)}, {Number(b.longitude).toFixed(5)}</span></span>
            <Button size="xs" variant="secondary" onClick={() => setEdit({ ...b, latitude: Number(b.latitude), longitude: Number(b.longitude) })}>Edit</Button>
          </li>
        ))}
      </ul>
      {edit && (
        <Modal open size="lg" onClose={() => setEdit(null)} title={edit.id ? `Edit ${edit.name}` : 'New branch'} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button disabled={edit.latitude == null} loading={m.isPending} onClick={() => m.mutate({ ...edit, phone: edit.phone || null })}>Save</Button></>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" required><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Phone"><Input value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
            <Field label="Address" required className="sm:col-span-2"><Input value={edit.address} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
            <div className="sm:col-span-2"><LocationPicker className="h-56" value={edit.latitude != null ? { lat: edit.latitude, lng: edit.longitude } : null} onChange={(p) => setEdit({ ...edit, latitude: p.lat, longitude: p.lng })} /></div>
            <Checkbox label="Default dispatch depot" checked={edit.isDefault} onChange={(v) => setEdit({ ...edit, isDefault: v })} />
            <Checkbox label="Active" checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} />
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
  const m = useMutation({ mutationFn: (t: any) => api.put('/admin/notification-templates', t), onSuccess: () => { toast.success('Template saved'); setEdit(null); qc.invalidateQueries({ queryKey: ['templates'] }); }, onError: toast.error });
  if (!q.data) return <LoadingBlock />;
  const d = q.data;
  const find = (ev: string, ch: string) => d.templates.find((t: any) => t.event === ev && t.channel === ch);
  return (
    <div className="space-y-5">
      <Alert tone="info" title="Channels">
        In-app notifications are active. SMS: <b>{d.providers.SMS}</b> · E-mail: <b>{d.providers.EMAIL}</b> · WhatsApp: <b>{d.providers.WHATSAPP}</b>. Messages for channels without a provider are recorded as “not configured” — they are never reported as sent. Placeholders: {'{{orderNumber}}'}, {'{{customerName}}'}, {'{{total}}'}, {'{{driverName}}'}, {'{{date}}'}, {'{{eta}}'}, {'{{reason}}'}…
      </Alert>
      <Card>
        <CardHeader title="Message templates" />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-[11px] text-ink-500 uppercase"><tr><th className="px-4 py-2 text-left">Event</th>{d.channels.map((c: string) => <th key={c} className="px-3 py-2 text-left">{c.replace('_', '-').toLowerCase()}</th>)}</tr></thead>
            <tbody>
              {d.events.map((ev: string) => (
                <tr key={ev} className="border-t border-ink-100">
                  <td className="px-4 py-2 text-xs font-medium">{ev.replace(/_/g, ' ').toLowerCase()}</td>
                  {d.channels.map((ch: string) => {
                    const t = find(ev, ch);
                    return (
                      <td key={ch} className="px-3 py-2">
                        <button className="text-xs text-brand hover:underline" onClick={() => setEdit(t ?? { event: ev, channel: ch, title: d.defaults[ev].title, body: d.defaults[ev].body, active: ch === 'IN_APP' })}>
                          {t ? (t.active ? 'Custom' : 'Off') : ch === 'IN_APP' ? 'Default' : 'Not set'}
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
          title="Outbound message log"
          subtitle={out.data?.emailConfigured ? 'E-mail sending is configured. Last 200 messages.' : 'E-mail sending is not configured on the server (EMAIL_PROVIDER / SMTP_URL). Last 200 messages.'}
          actions={<Button size="sm" variant="secondary" onClick={() => api.post('/admin/outbound-messages/retry').then((r: any) => { toast.success(`${r.requeued} message(s) queued again`); qc.invalidateQueries({ queryKey: ['outbound'] }); }).catch(toast.error)}>Retry failed</Button>}
        />
        <ul className="scroll-thin max-h-80 divide-y divide-ink-100 overflow-y-auto text-xs">
          {out.data?.messages.map((x: any) => (
            <li key={x.id} className="px-4 py-2"><Badge tone={x.status === 'SENT' ? 'green' : x.status === 'FAILED' ? 'red' : 'gray'}>{x.status.replace('_', ' ').toLowerCase()}</Badge> <b>{x.channel}</b> → {/\.invalid$/.test(x.recipient) ? 'phone-only customer' : x.recipient}{x.error && <span className="text-red-700"> · {x.error}</span>} · {x.subject} · {fmtDateTime(x.createdAt)}</li>
          ))}
        </ul>
      </Card>
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={`${edit.event.replace(/_/g, ' ').toLowerCase()} · ${edit.channel}`} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate({ event: edit.event, channel: edit.channel, title: edit.title, body: edit.body, active: edit.active })}>Save</Button></>}>
          <div className="space-y-3">
            <Field label="Title / subject"><Input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
            <Field label="Message"><Textarea rows={4} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
            <Checkbox label="Active" checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} />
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
      toast.success('Logo uploaded');
      qc.invalidateQueries({ queryKey: ['admin-settings'] });
      qc.invalidateQueries({ queryKey: ['public-config'] });
    } catch (e) {
      toast.error(e);
    }
  };
  const tabs: { value: Tab; label: string }[] = [
    ...(can('settings.manage')
      ? ([
          { value: 'company', label: 'Company' },
          { value: 'branding', label: 'Branding' },
          { value: 'fleet', label: 'Truck capacities' },
          { value: 'dispatch', label: 'Dispatch & grouping' },
          { value: 'fees', label: 'Delivery fees' },
          { value: 'scheduling', label: 'Hours & scheduling' },
          { value: 'orders', label: 'Orders & inventory' },
          { value: 'payments', label: 'Payment methods' },
        ] as const)
      : []),
    ...(can('branches.manage') ? [{ value: 'branches' as const, label: 'Branches' }] : []),
    ...(can('settings.manage') ? [{ value: 'templates' as const, label: 'Notifications' }] : []),
  ];
  if (can('settings.manage') && q.isLoading) return <LoadingBlock rows={8} />;
  if (q.error) return <ErrorState error={q.error} />;
  const s: AllSettings | undefined = q.data?.settings;

  return (
    <div className="max-w-5xl">
      <PageHeader title="Settings" subtitle="Business configuration — no code changes needed. Every change is recorded in the audit log." />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'company' && s && (
        <Section k="company" initial={s.company} title="Company details" subtitle="Shown on invoices, the customer portal and exports.">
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
                <Field key={k} label={l}><Input value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} /></Field>
              ))}
            </div>
          )}
        </Section>
      )}
      {tab === 'branding' && s && (
        <div className="space-y-5">
          <Alert tone="info">Use the company's official logo and colours. Nothing here is invented — until a logo is uploaded the company name is shown as text.</Alert>
          <Card>
            <CardHeader title="Logo" actions={<Button size="sm" icon={ImageUp} onClick={() => logoRef.current?.click()}>Upload logo</Button>} />
            <div className="p-4">{s.branding.logoPath ? <img src={s.branding.logoPath} alt="Company logo" className="h-14" /> : <p className="text-sm text-ink-500">No logo uploaded.</p>}</div>
            <input ref={logoRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadLogo(f); e.target.value = ''; }} />
          </Card>
          <Section k="branding" initial={s.branding} title="Colours">
            {(v, set) => (
              <div className="grid gap-4 sm:grid-cols-2">
                {(['primaryColor', 'accentColor'] as const).map((k) => (
                  <Field key={k} label={k === 'primaryColor' ? 'Primary colour' : 'Accent colour'}>
                    <div className="flex gap-2"><input type="color" aria-label={k} value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} className="h-9 w-12 rounded border border-ink-200" /><Input value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} /></div>
                  </Field>
                ))}
              </div>
            )}
          </Section>
        </div>
      )}
      {tab === 'fleet' && s && (
        <Section k="truckCapacities" initial={s.truckCapacities} title="Truck capacity categories" subtitle="Trucks must belong to one of these categories. Capacity is a hard upper limit for loading.">
          {(v, set) => (
            <div className="space-y-2">
              {v.map((c, i) => (
                <div key={i} className="flex items-end gap-2">
                  <Field label={i === 0 ? 'Label' : undefined} className="flex-1"><Input value={c.label} onChange={(e) => set(v.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></Field>
                  <Field label={i === 0 ? 'Capacity (kg)' : undefined} className="w-40">{numIn(c.capacityKg, (n) => set(v.map((x, j) => (j === i ? { ...x, capacityKg: n } : x))))}</Field>
                  <IconButton icon={Trash2} label="Remove" onClick={() => set(v.filter((_, j) => j !== i))} />
                </div>
              ))}
              <Button size="sm" variant="secondary" icon={Plus} onClick={() => set([...v, { label: '', capacityKg: 0 }])}>Add category</Button>
            </div>
          )}
        </Section>
      )}
      {tab === 'dispatch' && s && (
        <Section k="dispatch" initial={s.dispatch} title="Grouping & route planning" subtitle={`Road routing provider: ${q.data.routingProvider === 'osrm' ? 'OSRM' : 'none configured (straight-line estimates)'}`}>
          {(v, set) => (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Proximity threshold (km)" hint="Max distance between orders suggested for one trip">{numIn(v.proximityKm, (n) => set({ ...v, proximityKm: n }), 0.1)}</Field>
              <Field label="Maximum stops per group">{numIn(v.maxStopsPerGroup, (n) => set({ ...v, maxStopsPerGroup: n }))}</Field>
              <Field label="Loading limit (% of rated capacity)" hint="e.g. 95 keeps a 5 % safety margin">{numIn(v.loadingLimitPercent, (n) => set({ ...v, loadingLimitPercent: n }))}</Field>
              <Field label="Average road speed (km/h)" hint="Used for arrival estimates">{numIn(v.averageSpeedKmh, (n) => set({ ...v, averageSpeedKmh: n }))}</Field>
              <Field label="Minutes per stop">{numIn(v.serviceMinutesPerStop, (n) => set({ ...v, serviceMinutesPerStop: n }))}</Field>
              <Field label="Default departure time"><Input type="time" value={v.defaultDepartureTime} onChange={(e) => set({ ...v, defaultDepartureTime: e.target.value })} /></Field>
              <div className="space-y-2 sm:col-span-2">
                <Checkbox label="Only group orders with the same preferred delivery date" checked={v.requireSameDate} onChange={(x) => set({ ...v, requireSameDate: x })} />
                <Checkbox label="Only group orders whose time windows overlap" checked={v.requireTimeWindowOverlap} onChange={(x) => set({ ...v, requireTimeWindowOverlap: x })} />
                <Checkbox label="Use road routing when a provider is configured" checked={v.useRoadRouting} onChange={(x) => set({ ...v, useRoadRouting: x })} />
              </div>
            </div>
          )}
        </Section>
      )}
      {tab === 'fees' && s && (
        <Section k="deliveryFees" initial={s.deliveryFees} title="Delivery fees">
          {(v, set) => (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Fee model">
                <Select value={v.mode} onChange={(e) => set({ ...v, mode: e.target.value as typeof v.mode })}>
                  <option value="NONE">No delivery fee</option>
                  <option value="FLAT">Flat fee per order</option>
                  <option value="PER_KM">Per km from the depot (straight-line)</option>
                </Select>
              </Field>
              {v.mode === 'FLAT' && <Field label="Flat fee (RWF)"><Input value={v.flatFee} onChange={(e) => set({ ...v, flatFee: e.target.value })} /></Field>}
              {v.mode === 'PER_KM' && (
                <>
                  <Field label="Fee per km (RWF)"><Input value={v.perKmFee} onChange={(e) => set({ ...v, perKmFee: e.target.value })} /></Field>
                  <Field label="Minimum fee (RWF)"><Input value={v.minimumFee} onChange={(e) => set({ ...v, minimumFee: e.target.value })} /></Field>
                </>
              )}
              {v.mode !== 'NONE' && <Field label="Free delivery from order subtotal (RWF)" hint="Leave empty to always charge"><Input value={v.freeAboveAmount ?? ''} onChange={(e) => set({ ...v, freeAboveAmount: e.target.value || null })} /></Field>}
            </div>
          )}
        </Section>
      )}
      {tab === 'scheduling' && s && (
        <Section k="scheduling" initial={s.scheduling} title="Business hours & delivery scheduling">
          {(v, set) => (
            <div className="space-y-5">
              <div className="space-y-2">
                {DAYS.map(([k, l]) => (
                  <div key={k} className="grid grid-cols-[110px_1fr_1fr_auto] items-center gap-2 text-sm">
                    <span>{l}</span>
                    <Input type="time" disabled={v.businessHours[k].closed} value={v.businessHours[k].open} onChange={(e) => set({ ...v, businessHours: { ...v.businessHours, [k]: { ...v.businessHours[k], open: e.target.value } } })} />
                    <Input type="time" disabled={v.businessHours[k].closed} value={v.businessHours[k].close} onChange={(e) => set({ ...v, businessHours: { ...v.businessHours, [k]: { ...v.businessHours[k], close: e.target.value } } })} />
                    <Checkbox label="Closed" checked={v.businessHours[k].closed} onChange={(x) => set({ ...v, businessHours: { ...v.businessHours, [k]: { ...v.businessHours[k], closed: x } } })} />
                  </div>
                ))}
              </div>
              <div>
                <p className="mb-2 text-sm font-medium">Delivery time windows offered to customers</p>
                {v.deliveryWindows.map((w, i) => (
                  <div key={i} className="mb-2 flex items-center gap-2">
                    <Input type="time" className="w-36" value={w.start} onChange={(e) => set({ ...v, deliveryWindows: v.deliveryWindows.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} />
                    <span>–</span>
                    <Input type="time" className="w-36" value={w.end} onChange={(e) => set({ ...v, deliveryWindows: v.deliveryWindows.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} />
                    <IconButton icon={Trash2} label="Remove window" onClick={() => set({ ...v, deliveryWindows: v.deliveryWindows.filter((_, j) => j !== i) })} />
                  </div>
                ))}
                <Button size="sm" variant="secondary" icon={Plus} onClick={() => set({ ...v, deliveryWindows: [...v.deliveryWindows, { start: '08:00', end: '10:00' }] })}>Add window</Button>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Minimum notice for same-day delivery (hours)">{numIn(v.minLeadTimeHours, (n) => set({ ...v, minLeadTimeHours: n }))}</Field>
                <Field label="How far ahead customers can book (days)">{numIn(v.maxDaysAhead, (n) => set({ ...v, maxDaysAhead: n }))}</Field>
              </div>
            </div>
          )}
        </Section>
      )}
      {tab === 'orders' && s && (
        <div className="space-y-5">
          <Section k="orders" initial={s.orders} title="Order rules">
            {(v, set) => (
              <div className="space-y-3">
                <Checkbox label="Orders must be fully paid and verified before dispatch" description="Pay-on-delivery methods (e.g. cash) are always exempt." checked={v.requirePaymentBeforeDispatch} onChange={(x) => set({ ...v, requirePaymentBeforeDispatch: x })} />
                <Checkbox label="Customers must be verified before they can order" checked={v.requireVerifiedCustomer} onChange={(x) => set({ ...v, requireVerifiedCustomer: x })} />
                <Checkbox label="New orders go straight to “Under review”" checked={v.autoMoveToReview} onChange={(x) => set({ ...v, autoMoveToReview: x })} />
                <Field label="Maximum quantity per product per order" className="max-w-xs">{numIn(v.maxQuantityPerLine, (n) => set({ ...v, maxQuantityPerLine: n }))}</Field>
              </div>
            )}
          </Section>
          <Section k="inventory" initial={s.inventory} title="Inventory">
            {(v, set) => <Field label="Default low-stock threshold (cylinders)" className="max-w-xs">{numIn(v.defaultLowStockThreshold, (n) => set({ ...v, defaultLowStockThreshold: n }))}</Field>}
          </Section>
        </div>
      )}
      {tab === 'payments' && <PaymentMethods />}
      {tab === 'branches' && <Branches />}
      {tab === 'templates' && <Templates />}
    </div>
  );
}
