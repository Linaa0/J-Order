/**
 * Phone numbers are stored in international form (+250788123456) so a
 * customer can sign in with any common way of writing their number:
 * 0788 123 456, 788123456, 250788123456 or +250 788 123 456.
 */
export const DEFAULT_COUNTRY_CODE = '250'; // Rwanda

export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let d = input.replace(/[^\d+]/g, '');
  if (!d) return null;
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0') && d.length === 10) d = DEFAULT_COUNTRY_CODE + d.slice(1);
  else if (d.length === 9 && /^7/.test(d)) d = DEFAULT_COUNTRY_CODE + d;
  if (!/^\d{9,15}$/.test(d)) return null;
  return `+${d}`;
}

/** Digits only, as WhatsApp links need them (wa.me/250788123456). */
export function whatsappDigits(input: string | null | undefined): string | null {
  const n = normalizePhone(input);
  return n ? n.slice(1) : null;
}

/** True when the sign-in identifier looks like an e-mail address rather than a phone number. */
export const looksLikeEmail = (identifier: string) => identifier.includes('@');

/** Builds a WhatsApp click-to-chat link with a pre-filled message. */
export function whatsappLink(phone: string | null | undefined, message?: string): string | null {
  const digits = whatsappDigits(phone);
  if (!digits) return null;
  return `https://wa.me/${digits}${message ? `?text=${encodeURIComponent(message)}` : ''}`;
}

/** Readable form, e.g. +250 788 123 456. */
export function formatPhone(input: string | null | undefined): string {
  const n = normalizePhone(input);
  if (!n) return input ?? '';
  const m = /^\+250(\d{3})(\d{3})(\d{3})$/.exec(n);
  return m ? `+250 ${m[1]} ${m[2]} ${m[3]}` : n;
}
