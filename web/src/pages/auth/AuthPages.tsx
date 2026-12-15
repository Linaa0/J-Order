import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building2, CheckCircle2, ShieldCheck, Truck, User } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { homeFor, useAuth } from '../../lib/auth';
import { useConfig, Wordmark } from '../../lib/branding';
import { LocationPicker } from '../../components/MapView';
import { Alert, Button, Field, Input, cx } from '../../components/ui';
import { LanguageSwitcher } from '../../components/Language';
import { errorMessage, t, useI18n } from '../../i18n';
import { looksLikeEmail, normalizePhone, whatsappLink } from '@jgo/shared';
import { MessageCircle } from 'lucide-react';

function AuthShell({ children, wide }: { children: ReactNode; wide?: boolean }) {
  const { company } = useConfig();
  return (
    <div className="grid min-h-full lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="relative hidden overflow-hidden bg-brand-ink p-10 text-white lg:flex lg:flex-col">
        <Wordmark light />
        <div className="mt-auto max-w-md">
          <h2 className="text-3xl leading-tight font-semibold tracking-tight">{t('auth.heroTitle')}</h2>
          <p className="mt-3 text-white/70">{t('auth.heroBody')}</p>
          <ul className="mt-8 space-y-4 text-sm">
            {[
              [Truck, t('auth.perk1Title'), t('auth.perk1Body')],
              [MessageCircle, t('auth.perk2Title'), t('auth.perk2Body')],
              [ShieldCheck, t('auth.perk3Title'), t('auth.perk3Body')],
            ].map(([Icon, title, d]) => {
              const I = Icon as typeof Truck;
              return (
                <li key={title as string} className="flex gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white/10">
                    <I className="size-4" />
                  </span>
                  <span>
                    <span className="block font-medium">{title as string}</span>
                    <span className="text-white/60">{d as string}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
        <p className="mt-10 text-xs text-white/40">
          © {new Date().getFullYear()} {company.name}
        </p>
        <div className="pointer-events-none absolute -top-24 -right-24 size-80 rounded-full bg-accent/20 blur-3xl" />
      </aside>
      <main className="flex items-start justify-center bg-white px-5 py-10 sm:items-center">
        <div className={cx('w-full', wide ? 'max-w-xl' : 'max-w-sm')}>
          <div className="mb-8 flex items-center justify-between">
            <span className="lg:hidden">
              <Wordmark />
            </span>
            <LanguageSwitcher className="ml-auto" />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

/** "Phone number or e-mail" sign-in field, shared by sign-in and password reset. */
function IdentifierField({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  return (
    <Field label={t('auth.identifier')} htmlFor="identifier" hint={t('auth.identifierHint')} error={error}>
      <Input
        id="identifier"
        type="text"
        inputMode={value && !looksLikeEmail(value) && /^[\d+\s-]*$/.test(value) ? 'tel' : 'email'}
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="0788 123 456"
        invalid={!!error}
        required
      />
    </Field>
  );
}

const validIdentifier = (v: string) => (looksLikeEmail(v) ? /^\S+@\S+\.\S+$/.test(v.trim()) : normalizePhone(v) !== null);
const strongPassword = (pw: string) => pw.length >= 10 && /[A-Za-z]/.test(pw) && /\d/.test(pw);

export function LoginPage() {
  const { user, loading } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  if (!loading && user) return <Navigate to={sp.get('next') ?? homeFor(user)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!validIdentifier(identifier)) return setFieldError(t('auth.identifierInvalid'));
    setFieldError(undefined);
    setBusy(true);
    try {
      await api.post('/auth/login', { identifier: identifier.trim(), password });
      const me = await qc.fetchQuery({ queryKey: ['me'], queryFn: () => api.get('/auth/me'), staleTime: 0 });
      const next = sp.get('next');
      nav(next && next.startsWith('/') ? next : homeFor(me.user), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? errorMessage(err) : t('auth.signInFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <h1 className="text-2xl font-semibold tracking-tight">{t('auth.signIn')}</h1>
      <p className="mt-1 text-sm text-ink-500">{t('auth.signInSubtitle')}</p>
      <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <IdentifierField value={identifier} onChange={setIdentifier} error={fieldError} />
        <Field
          label={
            <span className="flex justify-between">
              {t('auth.password')}
              <Link to="/forgot-password" className="text-xs font-medium text-brand hover:underline">
                {t('auth.forgotPassword')}
              </Link>
            </span>
          }
          htmlFor="password"
        >
          <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={busy}>
          {t('auth.signIn')}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-600">
        {t('auth.newCustomer')}{' '}
        <Link to="/register" className="font-medium text-brand hover:underline">
          {t('auth.createAccount')}
        </Link>
      </p>
    </AuthShell>
  );
}

export function RegisterPage() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { user } = useAuth();
  const { lang } = useI18n();
  const [step, setStep] = useState(1);
  const [f, setF] = useState({
    customerType: 'INDIVIDUAL' as 'INDIVIDUAL' | 'BUSINESS',
    fullName: '',
    businessName: '',
    email: '',
    phone: '',
    tin: '',
    purchaseCode: '',
    password: '',
    confirm: '',
    label: '',
    addressLine: '',
    district: '',
    sector: '',
    landmark: '',
  });
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [devLink, setDevLink] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  useEffect(() => {
    setF((x) => ({ ...x, label: x.customerType === 'BUSINESS' ? t('auth.labelBusiness') : t('auth.labelHome') }));
  }, [f.customerType]);
  if (user && !devLink) return <Navigate to={homeFor(user)} replace />;

  const validateStep1 = () => {
    const e: Record<string, string> = {};
    if (f.fullName.trim().length < 2) e.fullName = t('auth.errFullName');
    if (f.customerType === 'BUSINESS' && !f.businessName.trim()) e.businessName = t('auth.errBusinessName');
    if (!normalizePhone(f.phone)) e.phone = t('auth.errPhone');
    if (f.email.trim() && !/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = t('auth.errEmail');
    if (f.tin && !/^\d{9}$/.test(f.tin.replace(/\s/g, ''))) e.tin = t('auth.errTin');
    if (f.customerType === 'BUSINESS' && !f.tin) e.tin = t('auth.errTinRequired');
    setErrors(e);
    return !Object.keys(e).length;
  };
  const validateStep3 = () => {
    const e: Record<string, string> = {};
    if (!strongPassword(f.password)) e.password = t('auth.passwordRule');
    if (f.password !== f.confirm) e.confirm = t('auth.passwordsDontMatch');
    setErrors(e);
    return !Object.keys(e).length;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!validateStep3()) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ devVerificationLink?: string }>('/auth/register', {
        customerType: f.customerType,
        fullName: f.fullName,
        businessName: f.customerType === 'BUSINESS' ? f.businessName : null,
        email: f.email.trim() || null,
        phone: f.phone,
        tin: f.tin || null,
        purchaseCode: f.purchaseCode || null,
        password: f.password,
        language: lang,
        address: pin && f.addressLine.trim().length >= 3 ? { label: f.label, addressLine: f.addressLine, district: f.district || null, sector: f.sector || null, landmark: f.landmark || null, latitude: pin.lat, longitude: pin.lng } : null,
      });
      await qc.invalidateQueries({ queryKey: ['me'] });
      if (r.devVerificationLink) setDevLink(r.devVerificationLink);
      else nav('/app', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(errorMessage(err));
        if (Object.keys(err.fields).length) setErrors(err.fields);
        if (err.code === 'DUPLICATE_PHONE' || err.code === 'DUPLICATE_EMAIL' || Object.keys(err.fields).some((k) => ['phone', 'email', 'fullName', 'businessName', 'tin'].includes(k))) setStep(1);
      } else setError(t('auth.registerFailed'));
    } finally {
      setBusy(false);
    }
  };

  if (devLink) {
    return (
      <AuthShell>
        <CheckCircle2 className="size-10 text-emerald-600" />
        <h1 className="mt-3 text-2xl font-semibold">{t('auth.accountCreated')}</h1>
        <p className="mt-2 text-sm text-ink-600">{t('auth.verificationSent')}</p>
        <Alert tone="info" className="mt-4" title={t('auth.devMode')}>
          <a className="font-medium break-all underline" href={devLink}>
            {t('auth.verifyEmailLink')}
          </a>
        </Alert>
        <Button className="mt-6 w-full" onClick={() => nav('/app')}>
          {t('auth.continueToAccount')}
        </Button>
      </AuthShell>
    );
  }

  const steps = [t('auth.stepDetails'), t('auth.stepLocation'), t('auth.stepPassword')];
  return (
    <AuthShell wide>
      <Link to="/login" className="mb-4 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800">
        <ArrowLeft className="size-4" /> {t('auth.backToSignIn')}
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">{t('auth.createYourAccount')}</h1>
      <ol className="mt-4 mb-6 flex gap-2 text-xs font-medium" aria-label={t('auth.progress')}>
        {steps.map((s, i) => (
          <li key={s} className={cx('flex flex-1 flex-col gap-1.5', i + 1 <= step ? 'text-brand' : 'text-ink-400')}>
            <span className={cx('h-1 rounded-full', i + 1 <= step ? 'bg-brand' : 'bg-ink-200')} />
            {i + 1}. {s}
          </li>
        ))}
      </ol>
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      {step === 1 && (
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (validateStep1()) setStep(2);
          }}
        >
          <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label={t('auth.accountType')}>
            {(
              [
                ['INDIVIDUAL', t('auth.typeIndividual'), User],
                ['BUSINESS', t('auth.typeBusiness'), Building2],
              ] as const
            ).map(([v, label, Icon]) => (
              <button
                type="button"
                key={v}
                role="radio"
                aria-checked={f.customerType === v}
                onClick={() => setF((x) => ({ ...x, customerType: v }))}
                className={cx('focus-ring flex items-center gap-3 rounded-xl border p-3 text-left text-sm font-medium transition', f.customerType === v ? 'border-brand bg-brand/5 ring-1 ring-brand' : 'border-ink-200 hover:border-ink-300')}
              >
                <Icon className="size-5 text-brand" /> {label}
              </button>
            ))}
          </div>
          {f.customerType === 'BUSINESS' && (
            <Field label={t('auth.businessName')} required error={errors.businessName}>
              <Input value={f.businessName} onChange={set('businessName')} invalid={!!errors.businessName} />
            </Field>
          )}
          <Field label={f.customerType === 'BUSINESS' ? t('auth.contactPerson') : t('auth.fullName')} required error={errors.fullName}>
            <Input value={f.fullName} onChange={set('fullName')} autoComplete="name" invalid={!!errors.fullName} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('auth.phone')} required error={errors.phone} hint={t('auth.phoneHint')}>
              <Input type="tel" value={f.phone} onChange={set('phone')} autoComplete="tel" placeholder="0788 123 456" invalid={!!errors.phone} />
            </Field>
            <Field label={t('auth.emailOptional')} error={errors.email} hint={t('auth.emailHint')}>
              <Input type="email" value={f.email} onChange={set('email')} autoComplete="email" invalid={!!errors.email} />
            </Field>
            <Field label={t('auth.tin')} required={f.customerType === 'BUSINESS'} error={errors.tin} hint={t('auth.tinHint')}>
              <Input inputMode="numeric" value={f.tin} onChange={set('tin')} invalid={!!errors.tin} />
            </Field>
            <Field label={t('auth.purchaseCode')} hint={t('auth.purchaseCodeHint')}>
              <Input value={f.purchaseCode} onChange={set('purchaseCode')} />
            </Field>
          </div>
          <Button type="submit" className="w-full" size="lg">
            {t('common.continue')}
          </Button>
        </form>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <p className="text-sm text-ink-600">{t('auth.pinHelp')}</p>
          <LocationPicker value={pin} onChange={setPin} className="h-64" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('address.street')} className="sm:col-span-2">
              <Input value={f.addressLine} onChange={set('addressLine')} placeholder={t('address.streetPlaceholder')} />
            </Field>
            <Field label={t('address.district')}>
              <Input value={f.district} onChange={set('district')} />
            </Field>
            <Field label={t('address.sector')}>
              <Input value={f.sector} onChange={set('sector')} />
            </Field>
            <Field label={t('address.landmark')} className="sm:col-span-2">
              <Input value={f.landmark} onChange={set('landmark')} placeholder={t('address.landmarkPlaceholder')} />
            </Field>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setStep(1)}>
              {t('common.back')}
            </Button>
            <Button className="flex-1" onClick={() => setStep(3)}>
              {pin && f.addressLine.trim().length >= 3 ? t('common.continue') : t('auth.skipForNow')}
            </Button>
          </div>
        </div>
      )}

      {step === 3 && (
        <form className="space-y-4" onSubmit={submit} noValidate>
          <Field label={t('auth.password')} required error={errors.password} hint={t('auth.passwordRule')}>
            <Input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" invalid={!!errors.password} />
          </Field>
          <Field label={t('auth.confirmPassword')} required error={errors.confirm}>
            <Input type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" invalid={!!errors.confirm} />
          </Field>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setStep(2)}>
              {t('common.back')}
            </Button>
            <Button type="submit" className="flex-1" loading={busy}>
              {t('auth.createAccount')}
            </Button>
          </div>
        </form>
      )}
    </AuthShell>
  );
}

type ForgotResult = { channel: 'EMAIL' | 'SMS'; smsAvailable?: boolean; devResetLink?: string; devResetCode?: string };

export function ForgotPasswordPage() {
  const nav = useNavigate();
  const { company } = useConfig();
  const [identifier, setIdentifier] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [done, setDone] = useState<ForgotResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const help = whatsappLink(company.whatsapp, t('auth.whatsappResetMessage', { contact: identifier.trim() }));

  return (
    <AuthShell>
      <h1 className="text-2xl font-semibold tracking-tight">{t('auth.resetTitle')}</h1>
      {done ? (
        <div className="mt-4 space-y-4">
          {done.channel === 'EMAIL' && <Alert tone="success">{t('auth.resetEmailSent', { email: identifier.trim() })}</Alert>}
          {done.channel === 'SMS' && done.smsAvailable && (
            <>
              <Alert tone="success">{t('auth.resetSmsSent', { phone: identifier.trim() })}</Alert>
              {done.devResetCode && <Alert tone="info" title={t('auth.devMode')}>{done.devResetCode}</Alert>}
              <Button className="w-full" onClick={() => nav(`/reset-password?phone=${encodeURIComponent(normalizePhone(identifier) ?? identifier)}`)}>
                {t('auth.enterCode')}
              </Button>
            </>
          )}
          {done.channel === 'SMS' && !done.smsAvailable && (
            <>
              <Alert tone="info">{t('auth.resetByWhatsapp')}</Alert>
              {help && (
                <a href={help} target="_blank" rel="noopener noreferrer" className="focus-ring inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#25D366] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1ebe5a]">
                  <MessageCircle className="size-4" /> {t('whatsapp.contactUs')}
                </a>
              )}
            </>
          )}
          {done.devResetLink && (
            <Alert tone="info" title={t('auth.devMode')}>
              <a className="break-all underline" href={done.devResetLink}>
                {t('auth.openResetLink')}
              </a>
            </Alert>
          )}
          <Link to="/login" className="block text-center text-sm font-medium text-brand hover:underline">
            {t('auth.backToSignIn')}
          </Link>
        </div>
      ) : (
        <form
          className="mt-6 space-y-4"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            if (!validIdentifier(identifier)) return setFieldError(t('auth.identifierInvalid'));
            setFieldError(undefined);
            setBusy(true);
            try {
              setDone(await api.post<ForgotResult>('/auth/forgot-password', { identifier: identifier.trim() }));
            } catch (err) {
              setError(err instanceof ApiError ? errorMessage(err) : t('errors.INTERNAL'));
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="text-sm text-ink-600">{t('auth.resetIntro')}</p>
          {error && <Alert tone="error">{error}</Alert>}
          <IdentifierField value={identifier} onChange={setIdentifier} error={fieldError} />
          <Button type="submit" className="w-full" loading={busy}>
            {t('auth.continueReset')}
          </Button>
          <Link to="/login" className="block text-center text-sm text-ink-500 hover:text-ink-800">
            {t('auth.backToSignIn')}
          </Link>
        </form>
      )}
    </AuthShell>
  );
}

/** Choose a new password, either from an e-mailed link (?token=) or with an SMS code (?phone=). */
export function ResetPasswordPage() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const token = sp.get('token') ?? '';
  const phone = sp.get('phone') ?? '';
  const byPhone = !token && !!phone;
  return (
    <AuthShell>
      <h1 className="text-2xl font-semibold tracking-tight">{t('auth.chooseNewPassword')}</h1>
      {ok ? (
        <div className="mt-4 space-y-4">
          <Alert tone="success">{t('auth.passwordChanged')}</Alert>
          <Button className="w-full" onClick={() => nav('/login')}>
            {t('auth.signIn')}
          </Button>
        </div>
      ) : (
        <form
          className="mt-6 space-y-4"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            if (!strongPassword(pw)) return setError(t('auth.passwordRule'));
            if (pw !== confirm) return setError(t('auth.passwordsDontMatch'));
            setBusy(true);
            setError(null);
            try {
              if (byPhone) await api.post('/auth/reset-password/phone', { phone, code: code.trim(), password: pw });
              else await api.post('/auth/reset-password', { token, password: pw });
              setOk(true);
            } catch (err) {
              setError(err instanceof ApiError ? errorMessage(err) : t('errors.INTERNAL'));
            } finally {
              setBusy(false);
            }
          }}
        >
          {!token && !phone && <Alert tone="error">{t('auth.linkMissingToken')}</Alert>}
          {error && <Alert tone="error">{error}</Alert>}
          {byPhone && (
            <Field label={t('auth.smsCode')} hint={t('auth.smsCodeHint', { phone })}>
              <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            </Field>
          )}
          <Field label={t('auth.newPassword')} hint={t('auth.passwordRule')}>
            <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
          </Field>
          <Field label={t('auth.confirmNewPassword')}>
            <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
          </Field>
          <Button type="submit" className="w-full" loading={busy} disabled={(!token && !phone) || (byPhone && code.length !== 6)}>
            {t('auth.updatePassword')}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function VerifyEmailPage() {
  const [sp] = useSearchParams();
  const [state, setState] = useState<'working' | 'ok' | 'error'>('working');
  const [msg, setMsg] = useState('');
  const qc = useQueryClient();
  useEffect(() => {
    const token = sp.get('token');
    if (!token) {
      setState('error');
      setMsg(t('auth.linkMissingToken'));
      return;
    }
    api
      .post('/auth/verify-email/confirm', { token })
      .then(() => {
        setState('ok');
        qc.invalidateQueries({ queryKey: ['me'] });
      })
      .catch((e) => {
        setState('error');
        setMsg(e instanceof ApiError ? errorMessage(e) : t('errors.INTERNAL'));
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AuthShell>
      <h1 className="text-2xl font-semibold tracking-tight">{t('auth.emailVerification')}</h1>
      <div className="mt-4">
        {state === 'working' && <p className="text-sm text-ink-500">{t('auth.verifying')}</p>}
        {state === 'ok' && <Alert tone="success">{t('auth.emailVerified')}</Alert>}
        {state === 'error' && <Alert tone="error">{msg}</Alert>}
        <Link to="/" className="mt-6 block text-center text-sm font-medium text-brand hover:underline">
          {t('common.continue')}
        </Link>
      </div>
    </AuthShell>
  );
}
