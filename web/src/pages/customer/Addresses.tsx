import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { LocationPicker, MapView } from '../../components/MapView';
import { Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, ErrorState, Field, IconButton, Input, LoadingBlock, Modal, PageHeader, useToast } from '../../components/ui';
import { DistrictSelect } from '../../components/flow';
import { t } from '../../lib/i18n';

interface Addr {
  id?: number;
  label: string;
  addressLine: string;
  district: string | null;
  sector: string | null;
  landmark: string | null;
  contactPhone: string | null;
  latitude: string | number;
  longitude: string | number;
  isDefault: boolean;
}

function AddressForm({ initial, onClose }: { initial: Addr | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    label: initial?.label ?? t('Home'),
    addressLine: initial?.addressLine ?? '',
    district: initial?.district ?? '',
    sector: initial?.sector ?? '',
    landmark: initial?.landmark ?? '',
    contactPhone: initial?.contactPhone ?? '',
    isDefault: initial?.isDefault ?? false,
  });
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(initial ? { lat: Number(initial.latitude), lng: Number(initial.longitude) } : null);
  const m = useMutation({
    mutationFn: () => {
      const body = { ...f, district: f.district || null, sector: f.sector || null, landmark: f.landmark || null, contactPhone: f.contactPhone || null, latitude: pin!.lat, longitude: pin!.lng };
      return initial?.id ? api.put(`/customer/addresses/${initial.id}`, body) : api.post('/customer/addresses', body);
    },
    onSuccess: () => {
      toast.success(t('Address saved'));
      qc.invalidateQueries({ queryKey: ['addresses'] });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={initial?.id ? t('Edit address') : t('Add address')}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          <Button loading={m.isPending} disabled={!pin || f.addressLine.trim().length < 3 || !f.label.trim()} onClick={() => m.mutate()}>{t('Save address')}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <LocationPicker value={pin} onChange={setPin} className="h-64" />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Label')} required>
            <Input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder={t('Home, Restaurant, Office…')} />
          </Field>
          <Field label={t('Contact phone at this address')}>
            <Input type="tel" value={f.contactPhone} onChange={(e) => setF({ ...f, contactPhone: e.target.value })} />
          </Field>
          <Field label={t('Address / street')} required className="sm:col-span-2">
            <Input value={f.addressLine} onChange={(e) => setF({ ...f, addressLine: e.target.value })} />
          </Field>
          <Field label={t('District')} hint={t('Tells us if you are in Kigali or outside.')}>
            <DistrictSelect value={f.district ?? ''} onChange={(v) => setF({ ...f, district: v })} />
          </Field>
          <Field label={t('Sector')}>
            <Input value={f.sector} onChange={(e) => setF({ ...f, sector: e.target.value })} />
          </Field>
          <Field label={t('Landmark / directions')} className="sm:col-span-2">
            <Input value={f.landmark} onChange={(e) => setF({ ...f, landmark: e.target.value })} />
          </Field>
        </div>
        <Checkbox label={t('Use as my default delivery address')} checked={f.isDefault} onChange={(v) => setF({ ...f, isDefault: v })} />
      </div>
    </Modal>
  );
}

export default function Addresses() {
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<Addr | null | 'new'>(null);
  const [removing, setRemoving] = useState<Addr | null>(null);
  const q = useQuery({ queryKey: ['addresses'], queryFn: () => api.get<{ addresses: Addr[] }>('/customer/addresses') });
  const del = useMutation({
    mutationFn: (id: number) => api.del(`/customer/addresses/${id}`),
    onSuccess: () => {
      toast.success(t('Address removed'));
      setRemoving(null);
      qc.invalidateQueries({ queryKey: ['addresses'] });
    },
    onError: toast.error,
  });
  const list = q.data?.addresses ?? [];
  return (
    <div>
      <PageHeader title={t('Delivery addresses')} subtitle={t('Saved locations make checkout faster and help drivers find you.')} actions={<Button icon={Plus} onClick={() => setEditing('new')}>{t('Add address')}</Button>} />
      {q.isLoading ? (
        <LoadingBlock />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : !list.length ? (
        <Card>
          <EmptyState icon={MapPin} title={t('No saved addresses')} description={t('Add your home or business location.')} action={<Button icon={Plus} onClick={() => setEditing('new')}>{t('Add address')}</Button>} />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {list.map((a) => (
            <Card key={a.id} className="overflow-hidden">
              <MapView markers={[{ id: a.id!, lat: Number(a.latitude), lng: Number(a.longitude), color: '#e8591a' }]} className="h-36" />
              <div className="flex items-start gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-medium">
                    {a.label} {a.isDefault && <Badge tone="blue">{t('Default')}</Badge>}
                  </p>
                  <p className="mt-0.5 text-sm text-ink-600">{a.addressLine}</p>
                  <p className="text-xs text-ink-500">{[a.sector, a.district].filter(Boolean).join(', ')}</p>
                  {a.landmark && <p className="mt-1 text-xs text-ink-500">{a.landmark}</p>}
                </div>
                {!a.isDefault && (
                  <IconButton
                    icon={Star}
                    label={t('Make default')}
                    onClick={() =>
                      api
                        .put(`/customer/addresses/${a.id}`, { ...a, latitude: Number(a.latitude), longitude: Number(a.longitude), isDefault: true })
                        .then(() => qc.invalidateQueries({ queryKey: ['addresses'] }))
                        .catch(toast.error)
                    }
                  />
                )}
                <IconButton icon={Pencil} label={t('Edit')} onClick={() => setEditing(a)} />
                <IconButton icon={Trash2} label={t('Remove')} onClick={() => setRemoving(a)} className="hover:text-red-600" />
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && <AddressForm initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={t('Remove this address?')}
        description={t('Past orders keep their delivery details.')}
        tone="danger"
        confirmLabel={t('Remove')}
        loading={del.isPending}
        onConfirm={() => removing?.id && del.mutate(removing.id)}
      />
    </div>
  );
}
