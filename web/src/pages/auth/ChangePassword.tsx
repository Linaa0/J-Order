import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Wordmark } from '../../lib/branding';
import { Alert, Button, Field, Input, Modal, useToast } from '../../components/ui';
import { t, errorMessage } from '../../i18n';

function ChangePasswordForm({ onDone }: { onDone: () => void }) {
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (pw !== confirm) return setError(t('auth.passwordsDontMatch'));
        setBusy(true);
        setError(null);
        try {
          await api.post('/auth/change-password', { currentPassword: cur, newPassword: pw });
          onDone();
        } catch (err) {
          setError(err instanceof ApiError ? errorMessage(err) : (err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {error && <Alert tone="error">{error}</Alert>}
      <Field label={t('auth.currentPassword')}>
        <Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required />
      </Field>
      <Field label={t('auth.newPassword')} hint={t('auth.passwordRule')}>
        <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required />
      </Field>
      <Field label={t('auth.confirmNewPassword')}>
        <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
      </Field>
      <Button type="submit" className="w-full" loading={busy}>
        {t('auth.updatePassword')}
      </Button>
    </form>
  );
}

export function ChangePasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  return (
    <Modal open={open} onClose={onClose} title={t('menu.changePassword')} description={t('auth.otherDevicesSignedOut')} size="sm">
      <ChangePasswordForm
        onDone={() => {
          toast.success(t('auth.passwordChangedShort'));
          onClose();
        }}
      />
    </Modal>
  );
}

/** Shown instead of the app when an administrator set a temporary password. */
export function ChangePasswordGate() {
  const { refresh, logout } = useAuth();
  return (
    <div className="grid min-h-full place-items-center bg-ink-50 px-4">
      <div className="w-full max-w-sm rounded-2xl border border-ink-200 bg-white p-6 shadow-card">
        <Wordmark />
        <div className="mt-6 flex items-center gap-2">
          <KeyRound className="size-5 text-accent" />
          <h1 className="text-lg font-semibold">{t('auth.setOwnPassword')}</h1>
        </div>
        <p className="mt-1 mb-5 text-sm text-ink-500">{t('auth.temporaryPasswordBody')}</p>
        <ChangePasswordForm onDone={() => refresh()} />
        <button className="mt-4 w-full text-center text-sm text-ink-500 hover:text-ink-800" onClick={() => logout()}>
          {t('menu.signOut')}
        </button>
      </div>
    </div>
  );
}
