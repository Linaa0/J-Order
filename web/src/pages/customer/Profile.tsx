import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, MailWarning } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Alert, Badge, Button, Card, CardHeader, ErrorState, Field, Input, LoadingBlock, PageHeader, useToast } from '../../components/ui';

export default function Profile() {
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['profile'], queryFn: () => api.get('/customer/profile') });
  const [f, setF] = useState({ displayName: '', contactPerson: '', phone: '', tin: '', purchaseCode: '' });
  const [devLink, setDevLink] = useState<string | null>(null);
  useEffect(() => {
    const p = q.data?.profile;
    if (p) setF({ displayName: p.displayName, contactPerson: p.contactPerson ?? '', phone: p.phone, tin: p.tin ?? '', purchaseCode: p.purchaseCode ?? '' });
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put('/customer/profile', { ...f, contactPerson: f.contactPerson || null, tin: f.tin || null, purchaseCode: f.purchaseCode || null }),
    onSuccess: () => {
      toast.success('Profile updated');
      qc.invalidateQueries({ queryKey: ['profile'] });
      qc.invalidateQueries({ queryKey: ['me'] });
    },
    onError: toast.error,
  });
  const resend = useMutation({
    mutationFn: () => api.post<{ devVerificationLink?: string }>('/auth/verify-email/request'),
    onSuccess: (r) => {
      toast.success('Verification e-mail sent');
      if (r.devVerificationLink) setDevLink(r.devVerificationLink);
    },
    onError: toast.error,
  });
  if (q.isLoading) return <LoadingBlock />;
  if (q.error) return <ErrorState error={q.error} />;
  const p = q.data.profile;
  const business = p.customerType === 'BUSINESS';
  return (
    <div className="max-w-3xl">
      <PageHeader title="Profile" subtitle="Your account and invoicing details." />
      <div className="space-y-5">
        <Card>
          <CardHeader
            title="Account status"
            actions={p.verificationStatus === 'VERIFIED' ? <Badge tone="green">Verified customer</Badge> : <Badge tone="amber">Verification pending</Badge>}
          />
          <div className="space-y-3 p-4 text-sm">
            <p className="flex items-center gap-2">
              {user?.emailVerified ? <BadgeCheck className="size-4 text-emerald-600" /> : <MailWarning className="size-4 text-amber-600" />}
              {p.email} — {user?.emailVerified ? 'e-mail verified' : 'e-mail not yet verified'}
            </p>
            {!user?.emailVerified && (
              <Button size="sm" variant="secondary" loading={resend.isPending} onClick={() => resend.mutate()}>
                Resend verification e-mail
              </Button>
            )}
            {devLink && (
              <Alert tone="info" title="Development mode">
                <a href={devLink} className="break-all underline">
                  Open verification link
                </a>
              </Alert>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title={business ? 'Business details' : 'Personal details'} subtitle="Changing your name or TIN requires our team to verify your account again." />
          <form
            className="grid gap-4 p-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <Field label={business ? 'Business name' : 'Full name'} required className="sm:col-span-2">
              <Input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} />
            </Field>
            {business && (
              <Field label="Contact person">
                <Input value={f.contactPerson} onChange={(e) => setF({ ...f, contactPerson: e.target.value })} />
              </Field>
            )}
            <Field label="Phone" required>
              <Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            </Field>
            <Field label="TIN" required={business} hint="9 digits">
              <Input inputMode="numeric" value={f.tin} onChange={(e) => setF({ ...f, tin: e.target.value })} />
            </Field>
            <Field label="Purchase code">
              <Input value={f.purchaseCode} onChange={(e) => setF({ ...f, purchaseCode: e.target.value })} />
            </Field>
            <div className="sm:col-span-2">
              <Button type="submit" loading={save.isPending}>
                Save changes
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
