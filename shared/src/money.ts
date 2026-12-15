/**
 * Exact decimal arithmetic helpers.
 *
 * Money is stored in PostgreSQL as NUMERIC(14,2) and weights as NUMERIC(12,3).
 * In JavaScript we never add floats: values are converted to integer minor
 * units (1/100 RWF for money, grams for weight) using string parsing, summed
 * as integers, and converted back to fixed-point strings.
 */

function parseFixed(value: string | number, scale: number): number {
  const s = typeof value === 'number' ? value.toFixed(scale) : String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Invalid decimal value: "${value}"`);
  const negative = s.startsWith('-');
  const [intPart, fracPart = ''] = (negative ? s.slice(1) : s).split('.');
  // Round half-up on the first discarded digit
  const kept = (fracPart + '0'.repeat(scale)).slice(0, scale);
  const next = fracPart.length > scale ? Number(fracPart[scale]) : 0;
  let units = Number(intPart) * 10 ** scale + Number(kept || '0');
  if (next >= 5) units += 1;
  if (!Number.isSafeInteger(units)) throw new Error(`Decimal value out of range: "${value}"`);
  return negative ? -units : units;
}

function formatFixed(units: number, scale: number): string {
  const negative = units < 0;
  const abs = Math.abs(units);
  const int = Math.floor(abs / 10 ** scale);
  const frac = String(abs % 10 ** scale).padStart(scale, '0');
  return `${negative ? '-' : ''}${int}${scale ? '.' + frac : ''}`;
}

/** Money: string/number → integer cents. */
export const toCents = (v: string | number): number => parseFixed(v, 2);
/** Money: integer cents → "1234.50". */
export const fromCents = (c: number): string => formatFixed(c, 2);
/** Weight: kg string/number → integer grams. */
export const toGrams = (v: string | number): number => parseFixed(v, 3);
/** Weight: grams → "123.450" kg. */
export const fromGrams = (g: number): string => formatFixed(g, 3);

export function sumMoney(values: (string | number)[]): string {
  return fromCents(values.reduce<number>((acc, v) => acc + toCents(v), 0));
}

export function multiplyMoney(unit: string | number, qty: number): string {
  if (!Number.isInteger(qty)) throw new Error('Quantity must be an integer');
  return fromCents(toCents(unit) * qty);
}

export function multiplyWeight(unitKg: string | number, qty: number): string {
  if (!Number.isInteger(qty)) throw new Error('Quantity must be an integer');
  return fromGrams(toGrams(unitKg) * qty);
}

export function compareMoney(a: string | number, b: string | number): number {
  return Math.sign(toCents(a) - toCents(b));
}

export function subtractMoney(a: string | number, b: string | number): string {
  return fromCents(toCents(a) - toCents(b));
}

/** Format an amount for display, e.g. "RWF 12,500". RWF is shown without decimals unless non-zero. */
export function formatMoney(value: string | number | null | undefined, currency = 'RWF'): string {
  if (value === null || value === undefined || value === '') return '—';
  const cents = toCents(value);
  const hasFraction = cents % 100 !== 0;
  const n = cents / 100;
  return `${currency} ${n.toLocaleString('en-US', {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export function formatWeight(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const kg = toGrams(value) / 1000;
  if (kg >= 1000) return `${(kg / 1000).toLocaleString('en-US', { maximumFractionDigits: 2 })} t`;
  return `${kg.toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`;
}
