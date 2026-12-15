import { useEffect, type ReactNode } from 'react';
import { Globe } from 'lucide-react';
import { LANGUAGES, LANGUAGE_NAMES, type Language } from '@jgo/shared';
import { t, useI18n } from '../i18n';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Wordmark } from '../lib/branding';
import { cx } from './ui';

/** Greeting shown on the first-visit picker, each in its own language. */
const WELCOME: Record<Language, string> = { rw: 'Murakaza neza', en: 'Welcome', fr: 'Bienvenue', sw: 'Karibu' };

/**
 * First visit: the visitor chooses a language before anything else.
 * The choice is remembered on this device and saved to their account.
 */
export function LanguageGate({ children }: { children: ReactNode }) {
  const { chosen, setLang } = useI18n();
  if (chosen) return <>{children}</>;
  return (
    <div className="grid min-h-dvh place-items-center bg-ink-50 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <Wordmark />
        </div>
        <div className="rounded-2xl border border-ink-200 bg-white p-6 shadow-card">
          <div className="mb-5 text-center">
            <Globe className="mx-auto size-7 text-brand" aria-hidden="true" />
            <h1 className="mt-2 text-lg font-semibold text-ink-900">Hitamo ururimi · Choose your language</h1>
            <p className="mt-1 text-sm text-ink-500">Choisissez votre langue · Chagua lugha yako</p>
          </div>
          <div className="grid gap-2">
            {LANGUAGES.map((l) => (
              <button
                key={l}
                type="button"
                lang={l}
                onClick={() => setLang(l)}
                className="focus-ring flex items-center justify-between rounded-xl border border-ink-200 px-4 py-3 text-left hover:border-brand hover:bg-brand/5"
              >
                <span className="text-base font-semibold text-ink-900">{LANGUAGE_NAMES[l]}</span>
                <span className="text-sm text-ink-500">{WELCOME[l]}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Compact language selector for headers and sign-in screens. */
export function LanguageSwitcher({ dark, className }: { dark?: boolean; className?: string }) {
  const { lang, setLang } = useI18n();
  return (
    <label className={cx('relative inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm', dark ? 'text-white/80 hover:bg-white/10' : 'text-ink-600 hover:bg-ink-100', className)}>
      <Globe className="size-4 shrink-0" aria-hidden="true" />
      <span className="font-medium uppercase">{lang}</span>
      <select
        value={lang}
        onChange={(e) => setLang(e.target.value as Language)}
        aria-label={t('common.language')}
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {LANGUAGES.map((l) => (
          <option key={l} value={l}>
            {LANGUAGE_NAMES[l]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Keeps the signed-in user's saved language in step with this device's choice. */
export function LanguageSync() {
  const { user } = useAuth();
  const { lang } = useI18n();
  useEffect(() => {
    if (user && user.language !== lang) void api.put('/auth/language', { language: lang }).catch(() => undefined);
  }, [user, lang]);
  return null;
}
