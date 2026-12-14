'use client'

import { useTranslations, useLocale } from 'next-intl'
import { MessageCircle } from 'lucide-react'
import { buttonVariants } from '@/components/ui/Button'
import { cn, formatDate } from '@/lib/utils'
import { PRODUCT_LABELS } from '@/lib/order-utils'
import { COMPANY_WHATSAPP_NUMBER, buildWhatsAppLink, orderTrackingUrl } from '@/lib/whatsapp'

export interface WhatsAppOrderSummary {
  id: string
  orderNumber: string
  deliveryAddress: string
  preferredDate: Date | string
  preferredTime: string | null
  items: Array<{ product: string; quantity: number }>
}

interface WhatsAppOrderButtonProps {
  order: WhatsAppOrderSummary
  /** Label key in the `whatsapp` namespace. */
  labelKey?: 'sendOrder' | 'openChat'
  variant?: 'primary' | 'outline' | 'secondary'
  className?: string
  onSent?: () => void
}

/**
 * Opens WhatsApp with the order details pre-filled for the company number and
 * records on the website that the order was sent.
 */
export function WhatsAppOrderButton({
  order,
  labelKey = 'sendOrder',
  variant = 'primary',
  className,
  onSent,
}: WhatsAppOrderButtonProps) {
  const t = useTranslations('whatsapp')
  const tp = useTranslations('products')
  const locale = useLocale()

  const items = order.items
    .map((item) =>
      t('itemLine', {
        quantity: item.quantity,
        product: tp.has(item.product as never)
          ? tp(item.product as never)
          : PRODUCT_LABELS[item.product as keyof typeof PRODUCT_LABELS] ?? item.product,
      })
    )
    .join('\n')

  const message = t('orderMessage', {
    orderNumber: order.orderNumber,
    items,
    address: order.deliveryAddress,
    date: formatDate(order.preferredDate, locale),
    time: order.preferredTime ?? '',
    link: orderTrackingUrl(order.id),
  })

  const href = buildWhatsAppLink(COMPANY_WHATSAPP_NUMBER, message)

  function recordSent() {
    // keepalive lets the request finish even if the browser switches to WhatsApp.
    void fetch(`/api/orders/${order.id}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'WHATSAPP_SENT' }),
      keepalive: true,
    })
      .then(() => onSent?.())
      .catch(() => undefined)
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={recordSent}
      className={cn(buttonVariants({ variant, size: 'md' }), 'w-full', className)}
    >
      <MessageCircle size={18} aria-hidden="true" />
      {t(labelKey)}
    </a>
  )
}
