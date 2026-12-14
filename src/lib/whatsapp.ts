/**
 * WhatsApp click-to-chat helpers.
 *
 * Orders are saved on the website first, then the customer sends them to the
 * company on WhatsApp with a pre-filled message. Nothing here calls a paid API:
 * it only builds https://wa.me links that open WhatsApp on the user's device.
 */

/** Company WhatsApp number in international format (digits only, no "+"). */
export const COMPANY_WHATSAPP_NUMBER = (
  process.env.NEXT_PUBLIC_COMPANY_WHATSAPP || '250789994422'
).replace(/\D/g, '')

/** Human-readable version of the company number, e.g. "+250 789 994 422". */
export function formatWhatsAppNumber(digits: string = COMPANY_WHATSAPP_NUMBER): string {
  const d = digits.replace(/\D/g, '')
  if (d.startsWith('250') && d.length === 12) {
    return `+250 ${d.slice(3, 6)} ${d.slice(6, 9)} ${d.slice(9)}`
  }
  return `+${d}`
}

/** Turns a local or international phone number into wa.me digits (Rwanda default). */
export function toWhatsAppDigits(phone: string | null | undefined): string | null {
  if (!phone) return null
  let d = phone.replace(/\D/g, '')
  if (!d) return null
  if (d.startsWith('00')) d = d.slice(2)
  if (d.startsWith('0') && d.length === 10) d = `250${d.slice(1)}`
  if (d.length === 9 && d.startsWith('7')) d = `250${d}`
  return d.length >= 10 ? d : null
}

/** Builds a click-to-chat link with a pre-filled message. */
export function buildWhatsAppLink(phoneDigits: string, message: string): string {
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(message)}`
}

/** Absolute link to an order's tracking page, for use inside WhatsApp messages. */
export function orderTrackingUrl(orderId: string, origin?: string): string {
  const base =
    origin ||
    process.env.NEXT_PUBLIC_APP_URL ||
    (typeof window !== 'undefined' ? window.location.origin : '')
  return `${base.replace(/\/$/, '')}/orders/${orderId}`
}
