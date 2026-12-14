import {
  COMPANY_WHATSAPP_NUMBER,
  buildWhatsAppLink,
  formatWhatsAppNumber,
  orderTrackingUrl,
  toWhatsAppDigits,
} from '@/lib/whatsapp'

describe('WhatsApp click-to-chat helpers', () => {
  it('uses the GES number by default', () => {
    expect(COMPANY_WHATSAPP_NUMBER).toBe('250789994422')
    expect(formatWhatsAppNumber()).toBe('+250 789 994 422')
  })

  it('normalises Rwandan phone numbers', () => {
    expect(toWhatsAppDigits('0788123456')).toBe('250788123456')
    expect(toWhatsAppDigits('+250 788 123 456')).toBe('250788123456')
    expect(toWhatsAppDigits('788123456')).toBe('250788123456')
    expect(toWhatsAppDigits('00250788123456')).toBe('250788123456')
    expect(toWhatsAppDigits('')).toBeNull()
    expect(toWhatsAppDigits(null)).toBeNull()
  })

  it('encodes the pre-filled message', () => {
    const link = buildWhatsAppLink('250789994422', 'Order JO-1\nTrack: https://x.app/orders/1')
    expect(link.startsWith('https://wa.me/250789994422?text=')).toBe(true)
    expect(decodeURIComponent(link.split('text=')[1])).toBe('Order JO-1\nTrack: https://x.app/orders/1')
  })

  it('builds absolute tracking links', () => {
    expect(orderTrackingUrl('abc', 'https://j-order.vercel.app/')).toBe('https://j-order.vercel.app/orders/abc')
  })
})
