export { formatMoney, formatWeight } from '@jgo/shared';
import { monthName, t, weekdayName } from './i18n';

const TZ = 'Africa/Kigali';

/** Calendar parts of a moment in Kigali time (or of a plain YYYY-MM-DD date). */
function parts(v: string | Date): { y: number; m: number; d: number; wd: number; hh: string; mm: string } | null {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-').map(Number);
    return { y, m: m - 1, d, wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), hh: '00', mm: '00' };
  }
  const dt = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(dt.getTime())) return null;
  const k = new Date(dt.getTime() + 2 * 3600_000); // Kigali is UTC+2 all year
  return { y: k.getUTCFullYear(), m: k.getUTCMonth(), d: k.getUTCDate(), wd: k.getUTCDay(), hh: String(k.getUTCHours()).padStart(2, '0'), mm: String(k.getUTCMinutes()).padStart(2, '0') };
}

/** "24 Dec 2026" in the chosen language. Options: weekday only, or without the year. */
export function fmtDate(v: string | Date | null | undefined, opts: { weekdayOnly?: boolean; noYear?: boolean } = {}) {
  if (!v) return '—';
  const p = parts(v);
  if (!p) return '—';
  if (opts.weekdayOnly) return weekdayName(p.wd);
  return opts.noYear ? `${p.d} ${monthName(p.m)}` : `${p.d} ${monthName(p.m)} ${p.y}`;
}

export function fmtDateTime(v: string | Date | null | undefined) {
  if (!v) return '—';
  const p = parts(v);
  if (!p) return '—';
  return `${p.d} ${monthName(p.m)} ${p.y}, ${p.hh}:${p.mm}`;
}

export function fmtTime(v: string | Date | null | undefined) {
  if (!v) return '—';
  const p = parts(v);
  return p ? `${p.hh}:${p.mm}` : '—';
}

export function fmtRelative(v: string | Date | null | undefined) {
  if (!v) return '—';
  const d = v instanceof Date ? v : new Date(v);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 45) return t('just now');
  if (diff < 3600) return t('{n} min ago', { n: Math.round(diff / 60) });
  if (diff < 86400) return t('{n} h ago', { n: Math.round(diff / 3600) });
  if (diff < 7 * 86400) return t('{n} days ago', { n: Math.round(diff / 86400) });
  return fmtDate(d);
}

export const fmtNum = (n: number | string | null | undefined, digits = 0) =>
  n === null || n === undefined || n === '' ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: digits });

export const fmtKg = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === '' ? '—' : `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`;

export const fmtWindow = (s?: string | null, e?: string | null) => (s && e ? `${s}–${e}` : t('Any time'));

/** Today's date in Kigali (YYYY-MM-DD). */
export function kigaliToday() {
  return new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10);
}
export function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Customers registered by staff without e-mail have an undeliverable placeholder address. */
export const displayEmail = (email: string | null | undefined) => (!email ? null : /\.invalid$/i.test(email) ? t('No e-mail (phone customer)') : email);

export const titleCase = (s: string) => s.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
