/**
 * Translations. The English text is the key: `t('Accept order')`. Each other
 * language has a dictionary from English to its own wording; anything missing
 * falls back to English, so the app never shows a blank or a code.
 *
 * Placeholders use braces: t('Placed {when}', { when: '2 min ago' }).
 *
 * The chosen language is saved in the browser (and on the user's account so
 * their messages arrive in it too). Changing language reloads the page so
 * every screen, including lists built when the app starts, is redrawn in it.
 */
import rw from '../i18n/rw.json';
import fr from '../i18n/fr.json';
import sw from '../i18n/sw.json';

export type Lang = 'en' | 'rw' | 'fr' | 'sw';

export const LANGUAGES: { code: Lang; name: string; short: string }[] = [
  { code: 'en', name: 'English', short: 'EN' },
  { code: 'rw', name: 'Ikinyarwanda', short: 'RW' },
  { code: 'fr', name: 'Français', short: 'FR' },
  { code: 'sw', name: 'Kiswahili', short: 'SW' },
];

const DICTS: Record<Lang, Record<string, string>> = { en: {}, rw, fr, sw };
const STORAGE_KEY = 'jgo.lang';

function detect(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) as Lang | null;
    if (saved && saved in DICTS) return saved;
  } catch {
    /* storage unavailable */
  }
  const nav = (typeof navigator !== 'undefined' ? navigator.language : 'en').slice(0, 2).toLowerCase();
  return (['rw', 'fr', 'sw'].includes(nav) ? nav : 'en') as Lang;
}

let current: Lang = detect();
if (typeof document !== 'undefined') document.documentElement.lang = current;

export const getLang = () => current;

/** Translates an English text, filling {placeholders}. */
export function t(text: string, vars?: Record<string, string | number | null | undefined>): string {
  if (text == null) return text;
  const out = (current !== 'en' && DICTS[current][text]) || text;
  if (!vars) return out;
  return out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k] ?? '') : m));
}

/** Picks the singular or plural wording, e.g. tn(n, '{n} order', '{n} orders'). */
export function tn(n: number, one: string, many: string, vars: Record<string, string | number> = {}) {
  return t(Number(n) === 1 ? one : many, { n: Number(n).toLocaleString('en-US'), ...vars });
}

/** Saves the language and redraws the app in it. */
export function setLang(lang: Lang, opts: { reload?: boolean } = {}) {
  if (!(lang in DICTS)) return;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* ignore */
  }
  if (lang === current) return;
  current = lang;
  if (opts.reload !== false) window.location.reload();
}

/* ------------------------------------------------------------ dates */

const MONTHS: Record<Lang, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  rw: ['Mutarama', 'Gashyantare', 'Werurwe', 'Mata', 'Gicurasi', 'Kamena', 'Nyakanga', 'Kanama', 'Nzeri', 'Ukwakira', 'Ugushyingo', 'Ukuboza'],
  fr: ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'],
  sw: ['Januari', 'Februari', 'Machi', 'Aprili', 'Mei', 'Juni', 'Julai', 'Agosti', 'Septemba', 'Oktoba', 'Novemba', 'Desemba'],
};
const WEEKDAYS: Record<Lang, string[]> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  rw: ['Ku cyumweru', 'Kuwa mbere', 'Kuwa kabiri', 'Kuwa gatatu', 'Kuwa kane', 'Kuwa gatanu', 'Kuwa gatandatu'],
  fr: ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'],
  sw: ['Jumapili', 'Jumatatu', 'Jumanne', 'Jumatano', 'Alhamisi', 'Ijumaa', 'Jumamosi'],
};

export const monthName = (i: number) => MONTHS[current][i];
export const weekdayName = (i: number) => WEEKDAYS[current][i];
/** Monday-first weekday names (for charts). */
export const weekdaysMondayFirst = () => [1, 2, 3, 4, 5, 6, 0].map((i) => WEEKDAYS[current][i]);
