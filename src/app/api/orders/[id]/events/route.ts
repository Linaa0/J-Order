import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { z } from 'zod'
import { OrderStatus } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

/**
 * Customer-side order events:
 * - WHATSAPP_SENT: the customer opened WhatsApp to send the order to the company
 * - DELIVERY_CONFIRMED: the customer confirms they received the order
 * - PAYMENT_REPORTED: the customer says they have paid (the company still records the payment)
 */
const eventSchema = z.object({
  type: z.enum(['WHATSAPP_SENT', 'DELIVERY_CONFIRMED', 'PAYMENT_REPORTED']),
  note: z.string().trim().max(200).optional(),
})

const DELIVERY_CONFIRMABLE: OrderStatus[] = [
  OrderStatus.OUT_FOR_DELIVERY,
  OrderStatus.DELIVERED,
  OrderStatus.COMPLETED,
]

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions)
    const parsed = eventSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid data', details: parsed.error.flatten() }, { status: 400 })
    }

    const order = await prisma.order.findUnique({ where: { id: params.id } })
    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }

    // Same access rule as viewing the order: guest orders are reachable by their
    // tracking link; account orders need the owner (or staff) to be signed in.
    const role = session?.user?.role
    const isStaff = role === 'ADMIN' || role === 'ORDER_STAFF'
    const isOwner = Boolean(session?.user && order.clientId === session.user.id)
    if (!isOwner && !isStaff && !order.isGuestOrder) {
      return NextResponse.json({ error: session?.user ? 'Forbidden' : 'Unauthorized' }, { status: session?.user ? 403 : 401 })
    }

    const { type, note } = parsed.data
    const now = new Date()

    if (type === 'WHATSAPP_SENT') {
      const updated = await prisma.order.update({
        where: { id: order.id },
        // Keep the first time it was sent; re-opening the chat doesn't change history.
        data: { whatsappSentAt: order.whatsappSentAt ?? now },
      })
      return NextResponse.json({ data: updated })
    }

    if (type === 'PAYMENT_REPORTED') {
      if (order.paymentStatus === 'PAID') {
        return NextResponse.json({ error: 'Order is already paid' }, { status: 422 })
      }
      const updated = await prisma.order.update({
        where: { id: order.id },
        data: { customerReportedPaymentAt: now, customerPaymentNote: note || null },
      })
      return NextResponse.json({ data: updated })
    }

    // DELIVERY_CONFIRMED
    if (!DELIVERY_CONFIRMABLE.includes(order.status)) {
      return NextResponse.json({ error: 'Order is not out for delivery yet' }, { status: 422 })
    }
    if (order.customerConfirmedDeliveryAt) {
      return NextResponse.json({ data: order })
    }

    const updated = await prisma.$transaction(async (tx) => {
      const moveToDelivered = order.status === OrderStatus.OUT_FOR_DELIVERY
      const result = await tx.order.update({
        where: { id: order.id },
        data: {
          customerConfirmedDeliveryAt: now,
          ...(moveToDelivered ? { status: OrderStatus.DELIVERED } : {}),
        },
      })
      if (moveToDelivered) {
        await tx.orderStatusHistory.create({
          data: {
            orderId: order.id,
            changedBy: isStaff && session?.user ? session.user.id : order.clientId,
            oldStatus: order.status,
            newStatus: OrderStatus.DELIVERED,
          },
        })
      }
      return result
    })

    return NextResponse.json({ data: updated })
  } catch (error) {
    console.error('Order event error:', error)
    return NextResponse.json({ error: 'Failed to update order' }, { status: 500 })
  }
}
