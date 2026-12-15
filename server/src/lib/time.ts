/**
 * Kigali time helpers. Rwanda uses Central Africa Time (UTC+02:00) with no
 * daylight saving, so a fixed offset is exact. Timestamps are stored in UTC.
 */
export const KIGALI_OFFSET_MIN = 120;
export const TZ_SQL_OFFSET = `interval '2 hours'`;

/** Today's date in Kigali as YYYY-MM-DD. */
export function kigaliToday(now = new Date()): string {
  return new Date(now.getTime() + KIGALI_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/** Current Kigali time-of-day in minutes since midnight. */
export function kigaliMinutesNow(now = new Date()): number {
  const d = new Date(now.getTime() + KIGALI_OFFSET_MIN * 60_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** UTC instant for the start of a Kigali calendar day. */
export function kigaliDayStartUtc(date: string): Date {
  return new Date(new Date(`${date}T00:00:00.000Z`).getTime() - KIGALI_OFFSET_MIN * 60_000);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function dayOfWeekKey(date: string): 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun' {
  const keys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
  return keys[new Date(`${date}T00:00:00.000Z`).getUTCDay()];
}

export function kigaliYear(now = new Date()): number {
  return Number(kigaliToday(now).slice(0, 4));
}

export type RangePreset = 'today' | 'yesterday' | 'this_week' | 'this_month' | 'last_month' | 'last_30_days' | 'custom';

/** Resolves a reporting range to inclusive Kigali dates [from, to]. */
export function resolveRange(preset: RangePreset | undefined, from?: string, to?: string, now = new Date()) {
  const today = kigaliToday(now);
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const y = addDays(today, -1);
      return { from: y, to: y };
    }
    case 'this_week': {
      const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
      const monday = addDays(today, -((dow + 6) % 7));
      return { from: monday, to: today };
    }
    case 'this_month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'last_month': {
      const firstThis = `${today.slice(0, 7)}-01`;
      const lastPrev = addDays(firstThis, -1);
      return { from: `${lastPrev.slice(0, 7)}-01`, to: lastPrev };
    }
    case 'custom':
      if (from && to) return from <= to ? { from, to } : { from: to, to: from };
      return { from: addDays(today, -29), to: today };
    case 'last_30_days':
    default:
      return { from: addDays(today, -29), to: today };
  }
}
