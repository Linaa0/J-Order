import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, MailWarning } from 'lucide-react';
import { api } from '../../lib/api';
import { LANGUAGES, LANGUAGE_NAMES, type Language } from '@jgo/shared';
import { useI18n, t } from '../../i18n';
import { Select } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { Alert, Badge, Button, Card, CardHeader, ErrorState, Field, Input, LoadingBlock, PageHeader, useToast } from '../../components/ui';

export default function Profile() {
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['profile'], queryFn: () => api.get('/customer/profile') });
  const [f, setF] = useState({ displayName: '', contactPerson: '', phone: '', email: '', tin: '', purchaseCode: '' });
  const { lang, setLang } = useI18n();
  const [devLink, setDevLink] = useState<string | null>(null);
  useEffect(() => {
    const p = q.data?.profile;
    if (p) setF({ displayName: p.displayName, contactPerson: p.contactPerson ?? '', phone: p.phone, email: /\.invalid$/i.test(p.email) ? '' : p.email, tin: p.tin ?? '', purchaseCode: p.purchaseCode ?? '' });
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put('/customer/profile', { ...f, contactPerson: f.contactPerson || null, tin: f.tin || null, purchaseCode: f.purchaseCode || null }),
    onSuccess: () => {
      toast.success(t('profile.updated'));
      qc.invalidateQueries({ queryKey: ['profile'] });
      qc.invalidateQueries({ queryKey: ['me'] });
    },
    onError: toast.error,
  });
  const resend = useMutation({
    mutationFn: () => api.post<{ devVerificationLink?: string }>('/auth/verify-email/request'),
    onSuccess: (r) => {
      toast.success(t('profile.verificationSent'));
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
      <PageHeader title={t('menu.profile')} subtitle={t('profile.subtitle')} />
      <div className="space-y-5">
        <Card>
          <CardHeader
            title={t('profile.accountStatus')}
            actions={p.verificationStatus === 'VERIFIED' ? <Badge tone="green">{t('profile.verified')}</Badge> : <Badge tone="amber">{t('profile.pending')}</Badge>}
          />
          <div className="space-y-3 p-4 text-sm">
            <Field label={t('common.language')}>
              <Select value={lang} onChange={(e) => setLang(e.target.value as Language)}>
                {LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}
              </Select>
            </Field>
            {user?.hasEmail ? (
            <p className="flex items-center gap-2">
              {user?.emailVerified ? <BadgeCheck className="size-4 text-emerald-600" /> : <MailWarning className="size-4 text-amber-600" />}
              {p.email} — {user?.emailVerified ? t('profile.emailVerified') : t('profile.emailNotVerified')}
            </p>
            ) : (
              <p className="text-ink-600">{t('profile.phoneOnly')}</p>
            )}
            {user?.hasEmail && !user?.emailVerified && (
              <Button size="sm" variant="secondary" loading={resend.isPending} onClick={() => resend.mutate()}>
                {t('profile.resendVerification')}
              </Button>
            )}
            {devLink && (
              <Alert tone="info" title={t('auth.devMode')}>
                <a href={devLink} className="break-all underline">
                  {t('auth.verifyEmailLink')}
                </a>
              </Alert>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title={business ? t('profile.businessDetails') : t('profile.personalDetails')} subtitle={t('profile.reverifyNote')} />
          <form
            className="grid gap-4 p-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <Field label={business ? t('auth.businessName') : t('auth.fullName')} required className="sm:col-span-2">
              <Input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} />
            </Field>
            {business && (
              <Field label={t('auth.contactPerson')}>
                <Input value={f.contactPerson} onChange={(e) => setF({ ...f, contactPerson: e.target.value })} />
              </Field>
            )}
            <Field label={t('auth.phone')} required hint={t('profile.phoneSignInHint')}>
              <Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            </Field>
            <Field label={t('auth.emailOptional')} hint={t('auth.emailHint')}>
              <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            </Field>
            <Field label={t('auth.tin')} required={business} hint={t('auth.errTin')}>
              <Input inputMode="numeric" value={f.tin} onChange={(e) => setF({ ...f, tin: e.target.value })} />
            </Field>
            <Field label={t('auth.purchaseCode')}>
              <Input value={f.purchaseCode} onChange={(e) => setF({ ...f, purchaseCode: e.target.value })} />
            </Field>
            <div className="sm:col-span-2">
              <Button type="submit" loading={save.isPending}>
                {t('common.saveChanges')}
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
