import { DELIVERY_AREA_LABELS, PROBLEM_CATEGORY_LABELS } from '@jgo/shared';
import { t } from './i18n';

/**
 * Order-history and stock notes are written by the server in English, often
 * with a name, reference or typed text inside. This shows the fixed wording in
 * the reader's language and keeps names, references and typed text as written.
 */
const AREAS = Object.values(DELIVERY_AREA_LABELS).map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const CATEGORIES = Object.values(PROBLEM_CATEGORY_LABELS).map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

const PATTERNS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Payment (\S+) verified$/, (m) => t('Payment {ref} verified', { ref: m[1] })],
  [/^Payment (\S+) submitted$/, (m) => t('Payment {ref} submitted', { ref: m[1] })],
  [/^Payment (\S+) rejected$/, (m) => t('Payment {ref} rejected', { ref: m[1] })],
  [/^Payment (\S+) refunded$/, (m) => t('Payment {ref} refunded', { ref: m[1] })],
  [new RegExp(`^Accepted — (.+), (${AREAS})$`), (m) => t('Accepted — {way}, {area}', { way: m[1], area: t(m[2]) })],
  [/^Cancelled by customer: ([\s\S]*)$/, (m) => t('Cancelled by customer: {reason}', { reason: m[1] })],
  [/^Receipt confirmed by (.+) for the customer$/, (m) => t('Receipt confirmed by {name} for the customer', { name: m[1] })],
  [/^Handed to (.+) \((.+)\) — (\S+)$/, (m) => t('Handed to {driver} ({phone}) — {trip}', { driver: m[1], phone: m[2], trip: m[3] })],
  [/^Handed to driver \((.+)\)$/, (m) => t('Handed to driver ({ref})', { ref: m[1] })],
  [/^Deliver again: ([\s\S]*)$/, (m) => t('Deliver again: {resolution}', { resolution: m[1] })],
  [new RegExp(`^(${CATEGORIES}): ([\\s\\S]*)$`), (m) => t('{category}: {description}', { category: t(m[1]), description: m[2] })],
];

export function localizeNote(note: string | null | undefined): string {
  if (!note) return '';
  for (const [re, fn] of PATTERNS) {
    const m = note.match(re);
    if (m) return fn(m);
  }
  return t(note);
}
