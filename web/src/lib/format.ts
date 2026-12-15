export { formatMoney, formatWeight } from '@jgo/shared';
import { intlLocale, t } from '../i18n';

const TZ = 'Africa/Kigali';

export function fmtDate(v: string | Date | null | undefined, opts: Intl.DateTimeFormatOptions = {}) {
  if (!v) return '—';
  // Plain dates (YYYY-MM-DD) are calendar dates — format without timezone shifting.
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(intlLocale(), { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC', ...opts });
  }
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(intlLocale(), { day: '2-digit', month: 'short', year: 'numeric', timeZone: TZ, ...opts });
}

export function fmtDateTime(v: string | Date | null | undefined) {
  if (!v) return '—';
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(intlLocale(), { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ });
}

export function fmtTime(v: string | Date | null | undefined) {
  if (!v) return '—';
  const d = v instanceof Date ? v : new Date(v);
  return d.toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit', timeZone: TZ });
}

export function fmtRelative(v: string | Date | null | undefined) {
  if (!v) return '—';
  const d = v instanceof Date ? v : new Date(v);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 45) return t('time.justNow');
  if (diff < 3600) return t('time.minutesAgo', { n: Math.round(diff / 60) });
  if (diff < 86400) return t('time.hoursAgo', { n: Math.round(diff / 3600) });
  if (diff < 7 * 86400) return t('time.daysAgo', { n: Math.round(diff / 86400) });
  return fmtDate(d);
}

export const fmtNum = (n: number | string | null | undefined, digits = 0) =>
  n === null || n === undefined || n === '' ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: digits });

export const fmtKg = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === '' ? '—' : `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`;

export const fmtWindow = (s?: string | null, e?: string | null) => (s && e ? `${s}–${e}` : t('time.anyTime'));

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
export const displayEmail = (email: string | null | undefined) => (!email ? null : /\.invalid$/i.test(email) ? t('common.noEmail') : email);

export const titleCase = (s: string) => s.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
