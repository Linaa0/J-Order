import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, MailWarning } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Alert, Badge, Button, Card, CardHeader, ErrorState, Field, Input, LoadingBlock, PageHeader, useToast } from '../../components/ui';
import { t } from '../../lib/i18n';

export default function Profile() {
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['profile'], queryFn: () => api.get('/customer/profile') });
  const [f, setF] = useState({ displayName: '', contactPerson: '', phone: '', email: '', tin: '', purchaseCode: '' });
  const [devLink, setDevLink] = useState<string | null>(null);
  useEffect(() => {
    const p = q.data?.profile;
    if (p) setF({ displayName: p.displayName, contactPerson: p.contactPerson ?? '', phone: p.phone, email: /\.invalid$/i.test(p.email) ? '' : p.email, tin: p.tin ?? '', purchaseCode: p.purchaseCode ?? '' });
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put('/customer/profile', { ...f, email: f.email.trim() || null, contactPerson: f.contactPerson || null, tin: f.tin || null, purchaseCode: f.purchaseCode || null }),
    onSuccess: () => {
      toast.success(t('Profile updated'));
      qc.invalidateQueries({ queryKey: ['profile'] });
      qc.invalidateQueries({ queryKey: ['me'] });
    },
    onError: toast.error,
  });
  const resend = useMutation({
    mutationFn: () => api.post<{ devVerificationLink?: string }>('/auth/verify-email/request'),
    onSuccess: (r) => {
      toast.success(t('Verification e-mail sent'));
      if (r.devVerificationLink) setDevLink(r.devVerificationLink);
    },
    onError: toast.error,
  });
  if (q.isLoading) return <LoadingBlock />;
  if (q.error) return <ErrorState error={q.error} />;
  const p = q.data.profile;
  const business = p.customerType === 'BUSINESS';
  const hasEmail = !/\.invalid$/i.test(p.email);
  return (
    <div className="max-w-3xl">
      <PageHeader title={t('Profile')} subtitle={t('How you sign in, and the details on your invoices.')} />
      <div className="space-y-5">
        <Card>
          <CardHeader
            title={t('Account status')}
            actions={p.verificationStatus === 'VERIFIED' ? <Badge tone="green">{t('Verified customer')}</Badge> : <Badge tone="amber">{t('Verification pending')}</Badge>}
          />
          <div className="space-y-3 p-4 text-sm">
            <p className="text-ink-700">
              {hasEmail ? t('You sign in with {phone} or {email}.', { phone: p.phone, email: p.email }) : t('You sign in with {phone}.', { phone: p.phone })}
            </p>
            {!hasEmail ? (
              <p className="flex items-center gap-2 text-ink-600">
                <MailWarning className="size-4 text-amber-600" />{' '}{t('Add an email below to receive receipts and reset your password yourself.')}</p>
            ) : (
              <p className="flex items-center gap-2">
                {user?.emailVerified ? <BadgeCheck className="size-4 text-emerald-600" /> : <MailWarning className="size-4 text-amber-600" />}
                {user?.emailVerified ? t('Email confirmed') : t('Email not confirmed yet')}
              </p>
            )}
            {hasEmail && !user?.emailVerified && (
              <Button size="sm" variant="secondary" loading={resend.isPending} onClick={() => resend.mutate()}>{t('Resend verification e-mail')}</Button>
            )}
            {devLink && (
              <Alert tone="info" title={t('Development mode')}>
                <a href={devLink} className="break-all underline">{t('Open verification link')}</a>
              </Alert>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title={business ? t('Business details') : t('Your details')} subtitle={t('Add a TIN and purchase code if you need business invoices.')} />
          <form
            className="grid gap-4 p-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <Field label={business ? t('Business name') : t('Full name')} required className="sm:col-span-2">
              <Input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} />
            </Field>
            {business && (
              <Field label={t('Contact person')}>
                <Input value={f.contactPerson} onChange={(e) => setF({ ...f, contactPerson: e.target.value })} />
              </Field>
            )}
            <Field label={t('Phone')} required>
              <Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            </Field>
            <Field label={<span>{t('Email')}{' '}<span className="font-normal text-ink-400">{t('(optional)')}</span></span>}>
              <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            </Field>
            <Field label={<span>TIN {!business && <span className="font-normal text-ink-400">{t('(for business invoices)')}</span>}</span>} required={business} hint={t('9 digits')}>
              <Input inputMode="numeric" value={f.tin} onChange={(e) => setF({ ...f, tin: e.target.value })} />
            </Field>
            <Field label={t('Purchase code')}>
              <Input value={f.purchaseCode} onChange={(e) => setF({ ...f, purchaseCode: e.target.value })} />
            </Field>
            <div className="sm:col-span-2">
              <Button type="submit" loading={save.isPending}>{t('Save changes')}</Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
