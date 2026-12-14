'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { CheckCircle2, Clock } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'

interface CustomerOrderActionsProps {
  order: {
    id: string
    status: string
    paymentStatus: string
    customerConfirmedDeliveryAt?: Date | string | null
    customerReportedPaymentAt?: Date | string | null
  }
  onUpdated: () => void
}

const DELIVERY_CONFIRMABLE = ['OUT_FOR_DELIVERY', 'DELIVERED', 'COMPLETED']

/** Lets the customer confirm delivery and report payment from their side. */
export function CustomerOrderActions({ order, onUpdated }: CustomerOrderActionsProps) {
  const t = useTranslations('history')
  const [busy, setBusy] = useState<'delivery' | 'payment' | null>(null)
  const [showPaymentForm, setShowPaymentForm] = useState(false)
  const [paymentNote, setPaymentNote] = useState('')

  if (order.status === 'CANCELLED') return null

  const canConfirmDelivery = DELIVERY_CONFIRMABLE.includes(order.status) && !order.customerConfirmedDeliveryAt
  const canReportPayment = order.paymentStatus !== 'PAID' && !order.customerReportedPaymentAt
  const paymentPending = order.paymentStatus !== 'PAID' && Boolean(order.customerReportedPaymentAt)
  const deliveryDone = Boolean(order.customerConfirmedDeliveryAt)

  if (!canConfirmDelivery && !canReportPayment && !paymentPending && !deliveryDone) return null

  async function send(type: 'DELIVERY_CONFIRMED' | 'PAYMENT_REPORTED') {
    setBusy(type === 'DELIVERY_CONFIRMED' ? 'delivery' : 'payment')
    try {
      const res = await fetch(`/api/orders/${order.id}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          type === 'PAYMENT_REPORTED' ? { type, note: paymentNote.trim() || undefined } : { type }
        ),
      })
      if (!res.ok) throw new Error('failed')
      toast.success(type === 'DELIVERY_CONFIRMED' ? t('deliveryConfirmed') : t('paymentReported'))
      setShowPaymentForm(false)
      setPaymentNote('')
      onUpdated()
    } catch {
      toast.error(t('actionFailed'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card className="p-5 space-y-3">
      <h2 className="text-base font-semibold text-navy-900">{t('yourActions')}</h2>

      {deliveryDone && (
        <p className="flex items-center gap-2 text-sm text-green-700">
          <CheckCircle2 size={16} aria-hidden="true" />
          {t('deliveryConfirmedBadge')}
        </p>
      )}
      {paymentPending && (
        <p className="flex items-center gap-2 text-sm text-gray-600">
          <Clock size={16} aria-hidden="true" />
          {t('awaitingPaymentConfirmation')}
        </p>
      )}

      {(canConfirmDelivery || canReportPayment) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {canConfirmDelivery && (
            <Button
              variant="secondary"
              loading={busy === 'delivery'}
              disabled={busy !== null}
              onClick={() => void send('DELIVERY_CONFIRMED')}
            >
              {t('confirmDelivery')}
            </Button>
          )}
          {canReportPayment && !showPaymentForm && (
            <Button variant="outline" disabled={busy !== null} onClick={() => setShowPaymentForm(true)}>
              {t('reportPayment')}
            </Button>
          )}
        </div>
      )}

      {canReportPayment && showPaymentForm && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            void send('PAYMENT_REPORTED')
          }}
        >
          <label htmlFor="payment-note" className="block text-sm font-medium text-gray-700">
            {t('paymentNoteLabel')}
          </label>
          <input
            id="payment-note"
            value={paymentNote}
            maxLength={200}
            onChange={(e) => setPaymentNote(e.target.value)}
            placeholder={t('paymentNotePlaceholder')}
            className="w-full h-11 px-4 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
          />
          <Button type="submit" variant="outline" className="w-full" loading={busy === 'payment'} disabled={busy !== null}>
            {t('reportPayment')}
          </Button>
        </form>
      )}
    </Card>
  )
}
