import { getLang, t } from '../../lib/i18n';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, MessageCircle, Phone } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { homeFor, useAuth } from '../../lib/auth';
import { useConfig, Wordmark } from '../../lib/branding';
import { LanguagePicker } from '../../components/LanguagePicker';
import { Cylinder } from '../../components/Cylinder';
import { Alert, Button, Field, Input, cx } from '../../components/ui';

/** Only same-site paths are followed after sign-in. */
function safeNext(v: string | null) {
  return v && v.startsWith('/') && !v.startsWith('//') ? v : null;
}

function AuthShell({ children }: { children: ReactNode }) {
  const { company } = useConfig();
  return (
    <div className="grid min-h-full lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative hidden flex-col overflow-hidden bg-brand text-white lg:flex">
        <div className="p-10">
          <Link to="/" className="focus-ring inline-block rounded">
            <Wordmark light />
          </Link>
        </div>
        <div className="px-10">
          <p className="text-sm font-semibold text-sky">{t('Clean Energy, Live Better')}</p>
          <h2 className="mt-3 max-w-sm text-[40px] leading-[1.05] font-extrabold tracking-[-0.035em]">{t('Cooking gas, delivered to your door.')}</h2>
          <p className="mt-4 max-w-sm text-white/75">{t('Order in a minute, choose when we come, and follow your gas until it reaches your kitchen.')}</p>
        </div>
        <div className="mt-auto flex h-56 items-end justify-center gap-3 px-10" aria-hidden>
          {[6, 12, 15, 50].map((kg) => (
            <Cylinder key={kg} kg={kg} tone="light" className="h-full max-w-[120px] min-w-0 flex-1" />
          ))}
        </div>
        <div className="h-4 bg-sky" />
      </aside>
      <main className="flex flex-col bg-white">
        <div className="flex items-center justify-between border-b border-ink-100 px-5 py-4 lg:justify-end lg:border-0">
          <Link to="/" className="focus-ring rounded lg:hidden">
            <Wordmark />
          </Link>
          <LanguagePicker />
        </div>
        <div className="flex flex-1 items-start justify-center px-5 py-10 sm:items-center">
          <div className="w-full max-w-sm">{children}</div>
        </div>
        {company.phone && (
          <p className="px-5 pb-6 text-center text-sm text-ink-500">{t('Need help? Call or WhatsApp')}{' '}
            <a href={`tel:+${company.phone.replace(/\D/g, '')}`} className="font-semibold text-brand hover:underline">
              {company.phone}
            </a>
          </p>
        )}
      </main>
    </div>
  );
}

function PasswordInput({ id, value, onChange, autoComplete, invalid }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string; invalid?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input id={id} type={show ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} invalid={invalid} className="h-12 pr-12 text-base" />
      <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? t('Hide password') : t('Show password')} className="absolute inset-y-0 right-0 grid w-12 place-items-center text-ink-400 hover:text-ink-700">
        {show ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
      </button>
    </div>
  );
}

const big = 'h-12 text-base';
const primaryBtn = 'focus-ring flex h-12 w-full items-center justify-center rounded-full bg-brand text-[15px] font-semibold text-white transition hover:bg-brand-ink disabled:opacity-60';

export function LoginPage() {
  const { user, loading } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const next = safeNext(sp.get('next'));
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!loading && user) return <Navigate to={next ?? homeFor(user)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) return setError(t('Enter your phone number or email and your password.'));
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/login', { identifier, password });
      const me = await qc.fetchQuery({ queryKey: ['me'], queryFn: () => api.get('/auth/me'), staleTime: 0 });
      nav(next ?? homeFor(me.user), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Sign-in failed. Check your connection and try again.'));
    } finally {
      setBusy(false);
    }
  };

  const toCheckout = next === '/app/checkout';
  return (
    <AuthShell>
      <h1 className="text-[28px] font-extrabold tracking-[-0.03em]">{toCheckout ? t('Sign in to finish your order') : t('Welcome back')}</h1>
      <p className="mt-1 text-ink-500">{toCheckout ? t('Your cylinders are saved. Sign in and pick a delivery time.') : t('Sign in with your phone number or email.')}</p>
      <form onSubmit={submit} className="mt-7 space-y-4" noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <Field label={t('Phone number or email')} htmlFor="identifier">
          <Input id="identifier" autoComplete="username" placeholder={t('078 123 4567 or you@email.com')} value={identifier} onChange={(e) => setIdentifier(e.target.value)} className={big} autoFocus />
        </Field>
        <Field
          label={
            <span className="flex justify-between">{t('Password')}<Link to="/forgot-password" className="text-xs font-semibold text-brand hover:underline">{t('Forgot password?')}</Link>
            </span>
          }
          htmlFor="password"
        >
          <PasswordInput id="password" value={password} onChange={setPassword} autoComplete="current-password" />
        </Field>
        <button type="submit" className={primaryBtn} disabled={busy}>
          {busy ? t('Signing in…') : t('Sign in')}
        </button>
      </form>
      <div className="mt-8 rounded-2xl bg-ink-50 p-4 text-center text-sm text-ink-600">{t('New to Jibu Gas One?')}{' '}
        <Link to={`/register${next ? `?next=${encodeURIComponent(next)}` : ''}`} className="font-semibold text-brand hover:underline">{t('Create an account')}</Link>
        <span className="block text-xs text-ink-500">{t('It takes less than a minute.')}</span>
      </div>
    </AuthShell>
  );
}

type CodeChannel = 'WHATSAPP' | 'SMS' | 'DEV';

/** Six-digit code box: numbers only, and phones offer the code from the message automatically. */
function CodeInput({ value, onChange, invalid }: { value: string; onChange: (v: string) => void; invalid?: boolean }) {
  return (
    <Input
      id="code"
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      placeholder="••••••"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      invalid={invalid}
      className="h-14 text-center text-2xl font-bold tracking-[0.5em]"
      autoFocus
    />
  );
}

function sentToText(channel: CodeChannel, phone: string) {
  if (channel === 'WHATSAPP') return t('We sent a 6-digit code to {phone} on WhatsApp.', { phone });
  if (channel === 'SMS') return t('We sent a 6-digit code to {phone} by SMS.', { phone });
  return t('Enter the 6-digit code for {phone}.', { phone });
}

/** Counts down to zero once a second (for "send again" buttons). */
function useCountdown() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);
  return [left, setLeft] as const;
}

export function RegisterPage() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const next = safeNext(sp.get('next'));
  const { user } = useAuth();
  const options = useQuery({ queryKey: ['signup-options'], queryFn: () => api.get<{ phoneVerification: boolean; channels: CodeChannel[] }>('/auth/signup-options'), staleTime: 300_000 });
  const [f, setF] = useState({ fullName: '', phone: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [devLink, setDevLink] = useState<string | null>(null);
  // Phone confirmation step
  const [step, setStep] = useState<'details' | 'code'>('details');
  const [sent, setSent] = useState<{ phone: string; channel: CodeChannel; devCode?: string } | null>(null);
  const [code, setCode] = useState('');
  const [resendIn, setResendIn] = useCountdown();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  if (user && !devLink) return <Navigate to={next ?? homeFor(user)} replace />;
  const after = next ?? '/app/shop';

  const validate = () => {
    const e: Record<string, string> = {};
    if (f.fullName.trim().length < 2) e.fullName = t('Enter your name');
    if (!/^\+?\d{9,15}$/.test(f.phone.replace(/[\s\-().]/g, ''))) e.phone = t('Enter a phone number such as 078 123 4567');
    if (f.email.trim() && !/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = t('Check this email address');
    if (f.password.length < 8 || !/[A-Za-z]/.test(f.password) || !/\d/.test(f.password)) e.password = t('Use at least 8 characters with a letter and a number');
    setErrors(e);
    return !Object.keys(e).length;
  };

  const showError = (err: unknown, fallback: string) => {
    if (err instanceof ApiError) {
      setError(err.message);
      if (Object.keys(err.fields).length) {
        setErrors(err.fields);
        setStep('details');
      }
    } else setError(fallback);
  };

  const createAccount = async (phoneVerificationToken?: string) => {
    const r = await api.post<{ devVerificationLink?: string }>('/auth/register', {
      fullName: f.fullName,
      phone: f.phone,
      email: f.email.trim() || null,
      password: f.password,
      language: getLang(),
      phoneVerificationToken: phoneVerificationToken ?? null,
    });
    await qc.invalidateQueries({ queryKey: ['me'] });
    if (r.devVerificationLink) setDevLink(r.devVerificationLink);
    else nav(after, { replace: true });
  };

  const sendCode = async (channel?: 'WHATSAPP' | 'SMS') => {
    const r = await api.post<{ channel: CodeChannel; resendInSeconds: number; devCode?: string }>('/auth/verify-phone/send', { phone: f.phone, channel, language: getLang() });
    setSent({ phone: f.phone, channel: r.channel, devCode: r.devCode });
    setResendIn(r.resendInSeconds);
    setCode('');
    setStep('code');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setBusy(true);
    setError(null);
    try {
      if (options.data?.phoneVerification) await sendCode();
      else await createAccount();
    } catch (err) {
      showError(err, t('Could not create your account. Check your connection and try again.'));
    } finally {
      setBusy(false);
    }
  };

  const confirmCode = async (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) return setError(t('Enter the 6-digit code'));
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ verificationToken: string }>('/auth/verify-phone/check', { phone: f.phone, code });
      await createAccount(r.verificationToken);
    } catch (err) {
      showError(err, t('Could not create your account. Check your connection and try again.'));
    } finally {
      setBusy(false);
    }
  };

  const resend = async (channel?: 'WHATSAPP' | 'SMS') => {
    setBusy(true);
    setError(null);
    try {
      await sendCode(channel);
    } catch (err) {
      showError(err, t('We could not send the code. Check the number and try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (devLink) {
    return (
      <AuthShell>
        <CheckCircle2 className="size-10 text-emerald-600" />
        <h1 className="mt-3 text-[28px] font-extrabold tracking-[-0.03em]">{t('You\'re in')}</h1>
        <p className="mt-2 text-ink-600">{t('We\'ve sent a link to your email so you can confirm it. You can order straight away.')}</p>
        <Alert tone="info" className="mt-4" title={t('Development mode')}>{t('No e-mail provider is configured, so here is the link:')}{' '}
          <a className="font-medium break-all underline" href={devLink}>{t('confirm email')}</a>
        </Alert>
        <button className={cx(primaryBtn, 'mt-6')} onClick={() => nav(after)}>
          {after === '/app/checkout' ? t('Continue to delivery') : t('Order gas')}
        </button>
      </AuthShell>
    );
  }

  if (step === 'code' && sent) {
    const smsToo = options.data?.channels.includes('SMS') && sent.channel === 'WHATSAPP';
    return (
      <AuthShell>
        <button type="button" onClick={() => { setStep('details'); setError(null); }} className="mb-5 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800">
          <ArrowLeft className="size-4" />{' '}{t('Change number')}</button>
        <h1 className="text-[28px] font-extrabold tracking-[-0.03em]">{t('Confirm your phone number')}</h1>
        <p className="mt-1 text-ink-500">{sentToText(sent.channel, sent.phone)}</p>
        <form className="mt-7 space-y-4" onSubmit={confirmCode} noValidate>
          {error && <Alert tone="error">{error}</Alert>}
          {sent.devCode && <Alert tone="info" title={t('Development mode')}>{t('No WhatsApp or SMS service is set up. The code is {code}.', { code: sent.devCode })}</Alert>}
          <Field label={t('Code')} htmlFor="code">
            <CodeInput value={code} onChange={setCode} />
          </Field>
          <button type="submit" className={primaryBtn} disabled={busy || code.length !== 6}>
            {busy ? t('Creating your account…') : t('Confirm and create account')}
          </button>
        </form>
        <div className="mt-6 flex flex-col items-center gap-2 text-sm">
          {resendIn > 0 ? (
            <p className="text-ink-500">{t('You can ask for a new code in {n} seconds.', { n: resendIn })}</p>
          ) : (
            <button type="button" onClick={() => resend()} disabled={busy} className="font-semibold text-brand hover:underline disabled:opacity-60">{t('Send a new code')}</button>
          )}
          {smsToo && resendIn <= 0 && (
            <button type="button" onClick={() => resend('SMS')} disabled={busy} className="font-semibold text-brand hover:underline disabled:opacity-60">{t('Send the code by SMS instead')}</button>
          )}
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <h1 className="text-[28px] font-extrabold tracking-[-0.03em]">{t('Create your account')}</h1>
      <p className="mt-1 text-ink-500">{next === '/app/checkout' ? t('Your cylinders are saved. One quick step and you can choose your delivery.') : t('Just your name, phone number and a password.')}</p>
      <form className="mt-7 space-y-4" onSubmit={submit} noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <Field label={t('Your name')} error={errors.fullName} htmlFor="fullName">
          <Input id="fullName" value={f.fullName} onChange={set('fullName')} autoComplete="name" invalid={!!errors.fullName} className={big} autoFocus />
        </Field>
        <Field
          label={t('Phone number')}
          error={errors.phone}
          hint={!errors.phone && (options.data?.phoneVerification ? t('We\'ll send a code to this number to confirm it. The driver calls it when delivering.') : t('The driver calls this number when delivering.'))}
          htmlFor="phone"
        >
          <Input id="phone" type="tel" inputMode="tel" placeholder="078 123 4567" value={f.phone} onChange={set('phone')} autoComplete="tel" invalid={!!errors.phone} className={big} />
        </Field>
        <Field label={t('Password')} error={errors.password} hint={!errors.password && t('At least 8 characters with a letter and a number.')} htmlFor="password">
          <PasswordInput id="password" value={f.password} onChange={(v) => setF((x) => ({ ...x, password: v }))} autoComplete="new-password" invalid={!!errors.password} />
        </Field>
        <Field label={<span>{t('Email')}{' '}<span className="font-normal text-ink-400">{t('(optional)')}</span></span>} error={errors.email} hint={!errors.email && t('For receipts and resetting your password.')} htmlFor="email">
          <Input id="email" type="email" value={f.email} onChange={set('email')} autoComplete="email" invalid={!!errors.email} className={big} />
        </Field>
        <button type="submit" className={primaryBtn} disabled={busy || options.isLoading}>
          {busy ? (options.data?.phoneVerification ? t('Sending the code…') : t('Creating your account…')) : options.data?.phoneVerification ? t('Continue') : t('Create account')}
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-600">{t('Already have an account?')}{' '}
        <Link to={`/login${next ? `?next=${encodeURIComponent(next)}` : ''}`} className="font-semibold text-brand hover:underline">{t('Sign in')}</Link>
      </p>
      <p className="mt-6 text-center text-xs leading-relaxed text-ink-400">{t('Ordering for a hotel, school or restaurant? Sign up the same way, then add your TIN for invoices in your profile.')}</p>
    </AuthShell>
  );
}

type ForgotResult = { channel: 'EMAIL'; devResetLink?: string } | { channel: 'PHONE'; codesAvailable: boolean; devResetCode?: string };

export function ForgotPasswordPage() {
  const { company } = useConfig();
  const nav = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [done, setDone] = useState<ForgotResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [changed, setChanged] = useState(false);
  const [resendIn, setResendIn] = useCountdown();
  const digits = company.phone.replace(/\D/g, '');

  const request = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<ForgotResult>('/auth/forgot-password', { identifier });
      setDone(r);
      setCode('');
      if (r.channel === 'PHONE' && r.codesAvailable) setResendIn(60);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const resetWithCode = async (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) return setError(t('Enter the 6-digit code'));
    if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return setError(t('Use at least 8 characters with a letter and a number'));
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/reset-password/phone', { phone: identifier, code, password: pw });
      setChanged(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const phoneCodes = done?.channel === 'PHONE' && done.codesAvailable;
  return (
    <AuthShell>
      <Link to="/login" className="mb-5 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800">
        <ArrowLeft className="size-4" />{' '}{t('Back to sign in')}</Link>
      <h1 className="text-[28px] font-extrabold tracking-[-0.03em]">{changed ? t('Password changed') : t('Reset your password')}</h1>
      {changed ? (
        <div className="mt-5 space-y-4">
          <Alert tone="success">{t('Your password has been changed and other sessions were signed out.')}</Alert>
          <button type="button" className={primaryBtn} onClick={() => nav('/login')}>{t('Sign in')}</button>
        </div>
      ) : phoneCodes ? (
        <form className="mt-5 space-y-4" onSubmit={resetWithCode} noValidate>
          <p className="text-ink-500">{t('If {phone} has an account, we sent it a 6-digit code on WhatsApp or by SMS. Enter it with your new password.', { phone: identifier })}</p>
          {error && <Alert tone="error">{error}</Alert>}
          {done.devResetCode && <Alert tone="info" title={t('Development mode')}>{t('No WhatsApp or SMS service is set up. The code is {code}.', { code: done.devResetCode })}</Alert>}
          <Field label={t('Code')} htmlFor="code">
            <CodeInput value={code} onChange={setCode} />
          </Field>
          <Field label={t('New password')} hint={t('At least 8 characters with a letter and a number.')} htmlFor="new-password">
            <PasswordInput id="new-password" value={pw} onChange={setPw} autoComplete="new-password" />
          </Field>
          <button type="submit" className={primaryBtn} disabled={busy}>{busy ? t('Saving…') : t('Change password')}</button>
          <div className="text-center text-sm">
            {resendIn > 0 ? (
              <p className="text-ink-500">{t('You can ask for a new code in {n} seconds.', { n: resendIn })}</p>
            ) : (
              <button type="button" onClick={request} disabled={busy} className="font-semibold text-brand hover:underline disabled:opacity-60">{t('Send a new code')}</button>
            )}
          </div>
        </form>
      ) : done ? (
        <div className="mt-5 space-y-4">
          {done.channel === 'EMAIL' ? (
            <Alert tone="success">{t('If this account has an email address, we\'ve sent it a reset link. The link works for 30 minutes.')}</Alert>
          ) : (
            <Alert tone="info">{t('We can\'t send codes to phones yet. Call or WhatsApp us and we\'ll reset your password for you.')}</Alert>
          )}
          {done.channel === 'EMAIL' && done.devResetLink && (
            <Alert tone="info" title={t('Development mode')}>
              <a className="break-all underline" href={done.devResetLink}>{t('Open the reset link')}</a>
            </Alert>
          )}
        </div>
      ) : (
        <form
          className="mt-6 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void request();
          }}
        >
          <p className="text-ink-500">{t('Enter the phone number or email you signed up with.')}</p>
          {error && <Alert tone="error">{error}</Alert>}
          <Field label={t('Phone number or email')} htmlFor="identifier">
            <Input id="identifier" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required autoComplete="username" className={big} />
          </Field>
          <button type="submit" className={primaryBtn} disabled={busy || identifier.trim().length < 3}>
            {busy ? t('Sending…') : t('Continue')}
          </button>
        </form>
      )}
      {digits && !changed && (
        <div className="mt-8 rounded-2xl bg-ink-50 p-4 text-sm text-ink-600">
          <p className="font-semibold text-ink-800">{t('Need help?')}</p>
          <p className="mt-1">{t('Call or WhatsApp us and we\'ll reset it for you.')}</p>
          <div className="mt-3 flex gap-2">
            <a href={`tel:+${digits}`} className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 font-semibold text-brand ring-1 ring-ink-200">
              <Phone className="size-4" />{' '}{t('Call')}</a>
            <a href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 font-semibold text-brand ring-1 ring-ink-200">
              <MessageCircle className="size-4" />{' '}{t('WhatsApp')}</a>
          </div>
        </div>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const token = sp.get('token') ?? '';
  return (
    <AuthShell>
      <h1 className="text-2xl font-semibold tracking-tight">{t('Choose a new password')}</h1>
      {ok ? (
        <div className="mt-4 space-y-4">
          <Alert tone="success">{t('Your password has been changed and other sessions were signed out.')}</Alert>
          <Button className="w-full" onClick={() => nav('/login')}>{t('Sign in')}</Button>
        </div>
      ) : (
        <form
          className="mt-6 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (pw !== confirm) return setError(t('Passwords do not match.'));
            setBusy(true);
            setError(null);
            try {
              await api.post('/auth/reset-password', { token, password: pw });
              setOk(true);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {!token && <Alert tone="error">{t('This link is missing its token. Request a new reset link.')}</Alert>}
          {error && <Alert tone="error">{error}</Alert>}
          <Field label={t('New password')} hint={t('At least 8 characters, including a letter and a number')}>
            <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
          </Field>
          <Field label={t('Confirm new password')}>
            <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
          </Field>
          <Button type="submit" className="w-full" loading={busy} disabled={!token}>{t('Update password')}</Button>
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
      setMsg('This link is missing its token.');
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
        setMsg(e.message);
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AuthShell>
      <h1 className="text-2xl font-semibold tracking-tight">{t('E-mail verification')}</h1>
      <div className="mt-4">
        {state === 'working' && <p className="text-sm text-ink-500">{t('Verifying…')}</p>}
        {state === 'ok' && <Alert tone="success">{t('Your e-mail address is verified. Thank you!')}</Alert>}
        {state === 'error' && <Alert tone="error">{msg}</Alert>}
        <Link to="/" className="mt-6 block text-center text-sm font-medium text-brand hover:underline">{t('Continue')}</Link>
      </div>
    </AuthShell>
  );
}
