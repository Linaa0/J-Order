import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building2, CheckCircle2, MapPin, ShieldCheck, Truck, User } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { homeFor, useAuth } from '../../lib/auth';
import { useConfig, Wordmark } from '../../lib/branding';
import { LocationPicker } from '../../components/MapView';
import { Alert, Button, Field, Input, cx } from '../../components/ui';

function AuthShell({ children, wide }: { children: ReactNode; wide?: boolean }) {
  const { company } = useConfig();
  return (
    <div className="grid min-h-full lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="relative hidden overflow-hidden bg-brand-ink p-10 text-white lg:flex lg:flex-col">
        <Wordmark light />
        <div className="mt-auto max-w-md">
          <h2 className="text-3xl leading-tight font-semibold tracking-tight">Cooking gas, delivered to your door.</h2>
          <p className="mt-3 text-white/70">Order LPG refills online, choose a delivery window, and track your delivery from approval to your doorstep.</p>
          <ul className="mt-8 space-y-4 text-sm">
            {[
              [Truck, 'Scheduled delivery across Kigali', 'Pick a date and time window that suits you.'],
              [MapPin, 'Precise drop-off', 'Pin your exact location so drivers find you first time.'],
              [ShieldCheck, 'Safe, verified handling', 'Every delivery is recorded with proof of delivery.'],
            ].map(([Icon, t, d]) => {
              const I = Icon as typeof Truck;
              return (
                <li key={t as string} className="flex gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white/10">
                    <I className="size-4" />
                  </span>
                  <span>
                    <span className="block font-medium">{t as string}</span>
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
          <div className="mb-8 lg:hidden">
            <Wordmark />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

export function LoginPage() {
  const { user, loading } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!loading && user) return <Navigate to={sp.get('next') ?? homeFor(user)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/login', { email, password });
      const me = await qc.fetchQuery({ queryKey: ['me'], queryFn: () => api.get('/auth/me'), staleTime: 0 });
      const next = sp.get('next');
      nav(next && next.startsWith('/') ? next : homeFor(me.user), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
      <p className="mt-1 text-sm text-ink-500">Customers, staff and drivers all sign in here.</p>
      <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field
          label={
            <span className="flex justify-between">
              Password
              <Link to="/forgot-password" className="text-xs font-medium text-brand hover:underline">
                Forgot password?
              </Link>
            </span>
          }
          htmlFor="password"
        >
          <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={busy}>
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-600">
        New customer?{' '}
        <Link to="/register" className="font-medium text-brand hover:underline">
          Create an account
        </Link>
      </p>
    </AuthShell>
  );
}

export function RegisterPage() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { user } = useAuth();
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
    label: 'Home',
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
    setF((x) => ({ ...x, label: x.customerType === 'BUSINESS' ? 'Business premises' : 'Home' }));
  }, [f.customerType]);
  if (user && !devLink) return <Navigate to={homeFor(user)} replace />;

  const validateStep1 = () => {
    const e: Record<string, string> = {};
    if (f.fullName.trim().length < 2) e.fullName = 'Enter your full name';
    if (f.customerType === 'BUSINESS' && !f.businessName.trim()) e.businessName = 'Enter the business name';
    if (!/^\S+@\S+\.\S+$/.test(f.email)) e.email = 'Enter a valid email';
    if (!/^\+?\d{9,15}$/.test(f.phone.replace(/[\s-]/g, ''))) e.phone = 'Enter a valid phone number';
    if (f.tin && !/^\d{9}$/.test(f.tin.replace(/\s/g, ''))) e.tin = 'A Rwandan TIN has 9 digits';
    if (f.customerType === 'BUSINESS' && !f.tin) e.tin = 'TIN is required for businesses';
    setErrors(e);
    return !Object.keys(e).length;
  };
  const validateStep3 = () => {
    const e: Record<string, string> = {};
    if (f.password.length < 10 || !/[A-Za-z]/.test(f.password) || !/\d/.test(f.password)) e.password = 'At least 10 characters with a letter and a number';
    if (f.password !== f.confirm) e.confirm = 'Passwords do not match';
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
        email: f.email,
        phone: f.phone,
        tin: f.tin || null,
        purchaseCode: f.purchaseCode || null,
        password: f.password,
        address: pin && f.addressLine.trim().length >= 3 ? { label: f.label, addressLine: f.addressLine, district: f.district || null, sector: f.sector || null, landmark: f.landmark || null, latitude: pin.lat, longitude: pin.lng } : null,
      });
      await qc.invalidateQueries({ queryKey: ['me'] });
      if (r.devVerificationLink) setDevLink(r.devVerificationLink);
      else nav('/app', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (Object.keys(err.fields).length) setErrors(err.fields);
      } else setError('Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  if (devLink) {
    return (
      <AuthShell>
        <CheckCircle2 className="size-10 text-emerald-600" />
        <h1 className="mt-3 text-2xl font-semibold">Account created</h1>
        <p className="mt-2 text-sm text-ink-600">We've sent a verification link to your email address.</p>
        <Alert tone="info" className="mt-4" title="Development mode">
          No e-mail provider is configured, so here is the verification link:{' '}
          <a className="font-medium break-all underline" href={devLink}>
            verify e-mail
          </a>
        </Alert>
        <Button className="mt-6 w-full" onClick={() => nav('/app')}>
          Continue to your account
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell wide>
      <Link to="/login" className="mb-4 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800">
        <ArrowLeft className="size-4" /> Back to sign in
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Create your account</h1>
      <ol className="mt-4 mb-6 flex gap-2 text-xs font-medium" aria-label="Progress">
        {['Your details', 'Delivery location', 'Password'].map((s, i) => (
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
          <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Account type">
            {(
              [
                ['INDIVIDUAL', 'Individual / household', User],
                ['BUSINESS', 'Business', Building2],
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
            <Field label="Business name" required error={errors.businessName}>
              <Input value={f.businessName} onChange={set('businessName')} invalid={!!errors.businessName} />
            </Field>
          )}
          <Field label={f.customerType === 'BUSINESS' ? 'Contact person' : 'Full name'} required error={errors.fullName}>
            <Input value={f.fullName} onChange={set('fullName')} autoComplete="name" invalid={!!errors.fullName} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email" required error={errors.email}>
              <Input type="email" value={f.email} onChange={set('email')} autoComplete="email" invalid={!!errors.email} />
            </Field>
            <Field label="Phone" required error={errors.phone} hint="e.g. +250 78X XXX XXX">
              <Input type="tel" value={f.phone} onChange={set('phone')} autoComplete="tel" invalid={!!errors.phone} />
            </Field>
            <Field label="TIN" required={f.customerType === 'BUSINESS'} error={errors.tin} hint="9-digit RRA Taxpayer Identification Number">
              <Input inputMode="numeric" value={f.tin} onChange={set('tin')} invalid={!!errors.tin} />
            </Field>
            <Field label="Purchase code" hint="Optional — used on your invoices">
              <Input value={f.purchaseCode} onChange={set('purchaseCode')} />
            </Field>
          </div>
          <Button type="submit" className="w-full" size="lg">
            Continue
          </Button>
        </form>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <p className="text-sm text-ink-600">Pin where we should deliver. You can add more addresses later.</p>
          <LocationPicker value={pin} onChange={setPin} className="h-64" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Address / street" className="sm:col-span-2">
              <Input value={f.addressLine} onChange={set('addressLine')} placeholder="e.g. KG 7 Ave, house 12" />
            </Field>
            <Field label="District">
              <Input value={f.district} onChange={set('district')} />
            </Field>
            <Field label="Sector">
              <Input value={f.sector} onChange={set('sector')} />
            </Field>
            <Field label="Landmark / directions" className="sm:col-span-2">
              <Input value={f.landmark} onChange={set('landmark')} placeholder="Near the blue gate, opposite the pharmacy…" />
            </Field>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button className="flex-1" onClick={() => setStep(3)}>
              {pin && f.addressLine.trim().length >= 3 ? 'Continue' : 'Skip for now'}
            </Button>
          </div>
        </div>
      )}

      {step === 3 && (
        <form className="space-y-4" onSubmit={submit} noValidate>
          <Field label="Password" required error={errors.password} hint="At least 10 characters, including a letter and a number">
            <Input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" invalid={!!errors.password} />
          </Field>
          <Field label="Confirm password" required error={errors.confirm}>
            <Input type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" invalid={!!errors.confirm} />
          </Field>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setStep(2)}>
              Back
            </Button>
            <Button type="submit" className="flex-1" loading={busy}>
              Create account
            </Button>
          </div>
        </form>
      )}
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState<{ devResetLink?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <AuthShell>
      <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
      {done ? (
        <div className="mt-4 space-y-4">
          <Alert tone="success">If an account exists for {email}, a reset link has been sent. It expires in 30 minutes.</Alert>
          {done.devResetLink && (
            <Alert tone="info" title="Development mode">
              <a className="break-all underline" href={done.devResetLink}>
                Open the reset link
              </a>
            </Alert>
          )}
          <Link to="/login" className="block text-center text-sm font-medium text-brand hover:underline">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form
          className="mt-6 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              setDone(await api.post('/auth/forgot-password', { email }));
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {error && <Alert tone="error">{error}</Alert>}
          <Field label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          </Field>
          <Button type="submit" className="w-full" loading={busy}>
            Send reset link
          </Button>
          <Link to="/login" className="block text-center text-sm text-ink-500 hover:text-ink-800">
            Back to sign in
          </Link>
        </form>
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
      <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
      {ok ? (
        <div className="mt-4 space-y-4">
          <Alert tone="success">Your password has been changed and other sessions were signed out.</Alert>
          <Button className="w-full" onClick={() => nav('/login')}>
            Sign in
          </Button>
        </div>
      ) : (
        <form
          className="mt-6 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (pw !== confirm) return setError('Passwords do not match.');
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
          {!token && <Alert tone="error">This link is missing its token. Request a new reset link.</Alert>}
          {error && <Alert tone="error">{error}</Alert>}
          <Field label="New password" hint="At least 10 characters, including a letter and a number">
            <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
          </Field>
          <Field label="Confirm new password">
            <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
          </Field>
          <Button type="submit" className="w-full" loading={busy} disabled={!token}>
            Update password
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
      <h1 className="text-2xl font-semibold tracking-tight">E-mail verification</h1>
      <div className="mt-4">
        {state === 'working' && <p className="text-sm text-ink-500">Verifying…</p>}
        {state === 'ok' && <Alert tone="success">Your e-mail address is verified. Thank you!</Alert>}
        {state === 'error' && <Alert tone="error">{msg}</Alert>}
        <Link to="/" className="mt-6 block text-center text-sm font-medium text-brand hover:underline">
          Continue
        </Link>
      </div>
    </AuthShell>
  );
}
