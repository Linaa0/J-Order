/**
 * WhatsApp click-to-chat helpers. Links open WhatsApp on the phone or computer
 * with a pre-filled message; nothing is sent until the person presses send.
 */
export const DEFAULT_COUNTRY_CODE = '250'; // Rwanda

/** Digits only in international form, as wa.me links need them (250788123456). */
export function whatsappDigits(input: string | null | undefined): string | null {
  if (!input) return null;
  let d = input.replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0') && d.length === 10) d = DEFAULT_COUNTRY_CODE + d.slice(1);
  else if (d.length === 9 && /^7/.test(d)) d = DEFAULT_COUNTRY_CODE + d;
  return /^\d{9,15}$/.test(d) ? d : null;
}

/** Builds a WhatsApp click-to-chat link with an optional pre-filled message. */
export function whatsappLink(phone: string | null | undefined, message?: string): string | null {
  const digits = whatsappDigits(phone);
  if (!digits) return null;
  return `https://wa.me/${digits}${message ? `?text=${encodeURIComponent(message)}` : ''}`;
}
