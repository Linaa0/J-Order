import { Globe } from 'lucide-react';
import { api } from '../lib/api';
import { getLang, LANGUAGES, setLang, t, type Lang } from '../lib/i18n';
import { useAuth } from '../lib/auth';
import { cx } from './ui';

/**
 * Language choice: English, Ikinyarwanda, Français, Kiswahili. It is saved in
 * the browser and, when signed in, on the account so messages arrive in it.
 */
export function LanguagePicker({ tone = 'light', className, compact = false }: { tone?: 'light' | 'dark'; className?: string; compact?: boolean }) {
  const { user } = useAuth();
  const lang = getLang();
  const change = async (l: Lang) => {
    if (user) await api.put('/auth/language', { language: l }).catch(() => undefined);
    setLang(l);
  };
  return (
    <label
      className={cx(
        'focus-within:ring-brand/30 relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold focus-within:ring-2',
        tone === 'dark' ? 'text-white/90 hover:bg-white/10' : 'text-ink-700 hover:bg-ink-100',
        className,
      )}
      title={t('Language')}
    >
      <Globe className="size-4 shrink-0" aria-hidden />
      <span className={compact ? 'tabular' : 'hidden sm:inline'}>{compact ? LANGUAGES.find((l) => l.code === lang)?.short : LANGUAGES.find((l) => l.code === lang)?.name}</span>
      {!compact && <span className="tabular sm:hidden">{LANGUAGES.find((l) => l.code === lang)?.short}</span>}
      <select
        aria-label={t('Language')}
        value={lang}
        onChange={(e) => change(e.target.value as Lang)}
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
}
