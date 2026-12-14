'use client'

import { useMemo } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { CheckCircle2, CreditCard, MessageCircle, PackageCheck, RefreshCw, ShoppingBag, Wallet } from 'lucide-react'
import { formatDateTime } from '@/lib/utils'
import { cn } from '@/lib/utils'

export interface TimelineOrder {
  createdAt: Date | string
  whatsappSentAt?: Date | string | null
  customerConfirmedDeliveryAt?: Date | string | null
  customerReportedPaymentAt?: Date | string | null
  customerPaymentNote?: string | null
  statusHistory?: Array<{
    id: string
    oldStatus: string | null
    newStatus: string
    reason: string | null
    createdAt: Date | string
    user?: { id: string; name: string | null; role: string } | null
  }>
  paymentHistory?: Array<{
    id: string
    method: string | null
    amountPaid: number | string
    reference: string | null
    note?: string | null
    createdAt: Date | string
    recorder?: { id: string; name: string | null } | null
  }>
}

type Actor = 'customer' | 'company'

interface TimelineEntry {
  key: string
  at: number
  icon: typeof ShoppingBag
  title: string
  details: string[]
  actor: Actor
  actorName?: string | null
  highlight?: boolean
}

interface OrderTimelineProps {
  order: TimelineOrder
  /** Staff view shows the names of the people who made each change. */
  showNames?: boolean
  className?: string
}

function toTime(value: Date | string): number {
  return new Date(value).getTime()
}

export function OrderTimeline({ order, showNames = false, className }: OrderTimelineProps) {
  const t = useTranslations('history')
  const tStatus = useTranslations('status')
  const tPayment = useTranslations('payment')
  const locale = useLocale()

  const entries = useMemo<TimelineEntry[]>(() => {
    const list: TimelineEntry[] = []
    const money = (value: number | string) =>
      new Intl.NumberFormat('rw-RW', { style: 'currency', currency: 'RWF', maximumFractionDigits: 0 }).format(Number(value))
    const statusLabel = (s: string) => (tStatus.has(s as never) ? tStatus(s as never) : s.replace(/_/g, ' '))

    const history = order.statusHistory ?? []
    const placedEntry = history.find((h) => h.oldStatus == null)
    list.push({
      key: 'placed',
      at: toTime(placedEntry?.createdAt ?? order.createdAt),
      icon: ShoppingBag,
      title: t('placed'),
      details: [],
      actor: 'customer',
    })

    if (order.whatsappSentAt) {
      list.push({
        key: 'whatsapp',
        at: toTime(order.whatsappSentAt),
        icon: MessageCircle,
        title: t('sentWhatsapp'),
        details: [],
        actor: 'customer',
      })
    }

    for (const h of history) {
      if (h === placedEntry) continue
      list.push({
        key: `status-${h.id}`,
        at: toTime(h.createdAt),
        icon: h.newStatus === 'DELIVERED' || h.newStatus === 'COMPLETED' ? PackageCheck : RefreshCw,
        title: t('statusChanged', { status: statusLabel(h.newStatus) }),
        details: h.reason ? [h.reason] : [],
        actor: h.user?.role === 'CLIENT' ? 'customer' : 'company',
        actorName: h.user?.name,
      })
    }

    for (const p of order.paymentHistory ?? []) {
      const details: string[] = []
      if (p.method) {
        details.push(t('paymentMethod', { method: tPayment.has(p.method as never) ? tPayment(p.method as never) : p.method }))
      }
      if (p.reference) details.push(t('paymentReference', { reference: p.reference }))
      if (p.note) details.push(p.note)
      list.push({
        key: `payment-${p.id}`,
        at: toTime(p.createdAt),
        icon: Wallet,
        title: t('paymentRecorded', { amount: money(p.amountPaid) }),
        details,
        actor: 'company',
        actorName: p.recorder?.name,
      })
    }

    if (order.customerReportedPaymentAt) {
      list.push({
        key: 'customer-payment',
        at: toTime(order.customerReportedPaymentAt),
        icon: CreditCard,
        title: t('customerReportedPayment'),
        details: order.customerPaymentNote ? [t('paymentReference', { reference: order.customerPaymentNote })] : [],
        actor: 'customer',
      })
    }

    if (order.customerConfirmedDeliveryAt) {
      list.push({
        key: 'customer-delivery',
        at: toTime(order.customerConfirmedDeliveryAt),
        icon: CheckCircle2,
        title: t('customerConfirmedDelivery'),
        details: [],
        actor: 'customer',
      })
    }

    list.sort((a, b) => b.at - a.at)
    if (list[0]) list[0].highlight = true
    return list
  }, [order, t, tStatus, tPayment])

  if (entries.length === 0) {
    return <p className={cn('text-sm text-gray-500', className)}>{t('empty')}</p>
  }

  return (
    <ol className={cn('space-y-0', className)}>
      {entries.map((entry, index) => {
        const Icon = entry.icon
        const isLast = index === entries.length - 1
        const actorLabel =
          showNames && entry.actor === 'company' && entry.actorName
            ? t('byName', { name: entry.actorName })
            : entry.actor === 'customer'
              ? t('byCustomer')
              : t('byCompany')
        return (
          <li key={entry.key} className="flex gap-3">
            <div className="flex flex-col items-center">
              <div
                className={cn(
                  'w-8 h-8 rounded-full flex items-center justify-center shrink-0',
                  entry.highlight ? 'bg-navy-900 text-white' : 'bg-gray-100 text-gray-500'
                )}
              >
                <Icon size={16} aria-hidden="true" />
              </div>
              {!isLast && <div className="w-px flex-1 bg-gray-200 my-1" />}
            </div>
            <div className={cn('flex-1 min-w-0', isLast ? 'pb-0' : 'pb-4')}>
              <p className={cn('text-sm font-medium', entry.highlight ? 'text-navy-900' : 'text-gray-700')}>
                {entry.title}
              </p>
              {entry.details.map((d) => (
                <p key={d} className="text-sm text-gray-500 mt-1 break-words">
                  {d}
                </p>
              ))}
              <p className="text-sm text-gray-400 mt-1">
                {actorLabel} · {formatDateTime(new Date(entry.at), locale)}
              </p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
