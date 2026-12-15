/**
 * App-wide translations: Kinyarwanda (default), English, French and Kiswahili.
 *
 * Use `t('namespace.key', { name: 'Value' })` anywhere — in components or in
 * plain helper functions. When the language changes, the whole app re-renders
 * (see I18nProvider), so module-level `t` calls always use the current language.
 */
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_LANGUAGE, isLanguage, LANGUAGES, type Language } from '@jgo/shared';
import en from './locales/en.json';
import rw from './locales/rw.json';
import fr from './locales/fr.json';
import sw from './locales/sw.json';

type Messages = Record<string, unknown>;

export { LANGUAGES, LANGUAGE_NAMES, type Language } from '@jgo/shared';

const CATALOGS: Record<Language, Messages> = { en, rw, fr, sw };
const STORAGE_KEY = 'jgo.lang';

/** BCP-47 locale used for dates and numbers. Kinyarwanda/Kiswahili fall back gracefully where browsers lack data. */
export const INTL_LOCALE: Record<Language, string> = { rw: 'rw-RW', en: 'en-GB', fr: 'fr-FR', sw: 'sw-KE' };

let current: Language = readStoredLanguage() ?? DEFAULT_LANGUAGE;

export function readStoredLanguage(): Language | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isLanguage(v) ? v : null;
  } catch {
    return null;
  }
}

export const currentLanguage = () => current;
export const intlLocale = () => INTL_LOCALE[current];

function lookup(catalog: unknown, key: string): string | undefined {
  let node: unknown = catalog;
  for (const part of key.split('.')) {
    if (node && typeof node === 'object' && part in (node as Record<string, unknown>)) node = (node as Record<string, unknown>)[part];
    else return undefined;
  }
  return typeof node === 'string' ? node : undefined;
}

export type Vars = Record<string, string | number | null | undefined>;

/** Translates a key into the current language (falls back to English, then to the key itself). */
export function t(key: string, vars?: Vars): string {
  const raw = lookup(CATALOGS[current], key) ?? lookup(en, key) ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) => (vars[name] === undefined || vars[name] === null ? m : String(vars[name])));
}

/** Like t(), but returns undefined when the key does not exist (for optional/dynamic keys). */
export function tMaybe(key: string, vars?: Vars): string | undefined {
  if (lookup(en, key) === undefined) return undefined;
  return t(key, vars);
}

/** Plural helper: uses `key.one` when n === 1, otherwise `key.other`. */
export function tn(key: string, n: number, vars?: Vars): string {
  return t(`${key}.${n === 1 ? 'one' : 'other'}`, { n, ...vars });
}

interface I18nState {
  lang: Language;
  /** True once the visitor has chosen a language (first-visit picker). */
  chosen: boolean;
  setLang: (lang: Language) => void;
}

const Ctx = createContext<I18nState | null>(null);
type Listener = (lang: Language) => void;
const listeners = new Set<Listener>();
/** Lets non-React code (e.g. the auth layer) react to language changes. */
export function onLanguageChange(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Language>(current);
  const [chosen, setChosen] = useState<boolean>(() => readStoredLanguage() !== null);

  const setLang = useCallback((next: Language) => {
    current = next;
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* private mode: language still applies for this visit */
    }
    setChosen(true);
    setLangState(next);
    listeners.forEach((fn) => fn(next));
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo(() => ({ lang, chosen, setLang }), [lang, chosen, setLang]);
  // Keyed on the language so every screen re-renders with the new texts.
  return (
    <Ctx.Provider value={value}>
      <Fragment key={lang}>{children}</Fragment>
    </Ctx.Provider>
  );
}

export function useI18n() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside I18nProvider');
  return v;
}

export const ALL_LANGUAGES = LANGUAGES;

/**
 * Text for an API error in the current language. Known error codes have their
 * own translation; other messages come from the server (in English).
 */
export function errorMessage(e: { code?: string; message: string; status?: number }): string {
  if (e.code) {
    const byCode = tMaybe(`errors.${e.code}`);
    if (byCode) return byCode;
  }
  return e.message;
}
