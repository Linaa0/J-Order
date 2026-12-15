import { and, eq } from 'drizzle-orm';
import { assertNoOverpayment, formatMoney, summarizePayments } from '@jgo/shared';
import type { Executor } from '../db/client';
import { customers, orders, paymentMethods, paymentTransactions, payments } from '../db/schema';
import { badRequest, notFound, unprocessable } from '../lib/errors';
import type { AuthContext } from '../http/auth';
import { audit } from './audit';
import { notifyStaff } from './notifications';
import { lockOrder, notifyOrderCustomer, recordOrderHistory } from './orders';
import { nextReference } from './references';

/**
 * Recomputes the order's amountPaid / paymentStatus from its payment records.
 * Payment status is stored separately from the order status (business rule 12).
 */
export async function refreshOrderPayment(tx: Executor, orderId: number, actorId: number | null, reason?: string) {
  const order = await lockOrder(tx, orderId);
  const rows = await tx.select({ amount: payments.amount, status: payments.status }).from(payments).where(eq(payments.orderId, orderId));
  const s = summarizePayments(order.total, rows);
  if (s.status !== order.paymentStatus || s.amountPaid !== Number(order.amountPaid).toFixed(2)) {
    await tx.update(orders).set({ paymentStatus: s.status, amountPaid: s.amountPaid, updatedAt: new Date() }).where(eq(orders.id, orderId));
    if (s.status !== order.paymentStatus) {
      await recordOrderHistory(tx, orderId, 'PAYMENT', order.paymentStatus, s.status, actorId, reason ?? null);
    }
  }
  return { order, summary: s };
}

export interface PaymentInput {
  orderId: number;
  amount: string;
  methodId?: number | null;
  providerReference?: string | null;
  payerPhone?: string | null;
  paidAt?: string | null;
  notes?: string | null;
  idempotencyKey?: string | null;
}

async function createPayment(
  tx: Executor,
  actor: AuthContext,
  input: PaymentInput,
  source: 'CUSTOMER' | 'STAFF' | 'DRIVER',
  verifyImmediately: boolean,
) {
  if (input.idempotencyKey) {
    const [dup] = await tx.select().from(payments).where(eq(payments.idempotencyKey, input.idempotencyKey));
    if (dup) return dup;
  }
  const order = await lockOrder(tx, input.orderId);
  if (['CANCELLED', 'REJECTED'].includes(order.status)) throw unprocessable('Payments cannot be recorded for a cancelled or rejected order.');
  const methodId = input.methodId ?? order.paymentMethodId;
  const [method] = await tx.select().from(paymentMethods).where(eq(paymentMethods.id, methodId));
  if (!method || !method.active) throw badRequest('Invalid payment method.');
  const providerRef = input.providerReference?.trim() || null;
  if (method.requiresReference && !providerRef && source === 'CUSTOMER')
    throw badRequest(`Enter the ${method.name} transaction reference so we can verify your payment.`);

  // Amount must not exceed what is still owed (verified + pending).
  const rows = await tx.select({ amount: payments.amount, status: payments.status }).from(payments).where(eq(payments.orderId, order.id));
  const s = summarizePayments(order.total, rows);
  const committed = (Number(s.amountPaid) + Number(s.pendingAmount)).toFixed(2);
  try {
    assertNoOverpayment(order.total, committed, input.amount);
  } catch (e) {
    throw unprocessable((e as Error).message, 'OVERPAYMENT');
  }

  const reference = await nextReference(tx, 'payment');
  const [payment] = await tx
    .insert(payments)
    .values({
      reference,
      orderId: order.id,
      customerId: order.customerId,
      methodId,
      amount: input.amount,
      providerReference: providerRef,
      payerPhone: input.payerPhone ?? null,
      status: verifyImmediately ? 'VERIFIED' : 'PENDING_VERIFICATION',
      paidAt: input.paidAt ? new Date(input.paidAt) : new Date(),
      submittedById: actor.user.id,
      source,
      verifiedById: verifyImmediately ? actor.user.id : null,
      verifiedAt: verifyImmediately ? new Date() : null,
      notes: input.notes ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
    })
    .returning();
  await tx.insert(paymentTransactions).values({ paymentId: payment.id, eventType: 'SUBMITTED', amount: payment.amount, actorId: actor.user.id, notes: input.notes ?? null });
  if (verifyImmediately) {
    await tx.insert(paymentTransactions).values({ paymentId: payment.id, eventType: 'VERIFIED', amount: payment.amount, actorId: actor.user.id, notes: 'Recorded and verified by finance' });
  }
  const { summary } = await refreshOrderPayment(tx, order.id, actor.user.id, `Payment ${reference} ${verifyImmediately ? 'verified' : 'submitted'}`);
  await audit(tx, actor, {
    action: verifyImmediately ? 'payment.record_verified' : 'payment.submit',
    entityType: 'payment',
    entityId: payment.id,
    summary: `${reference}: ${formatMoney(payment.amount)} via ${method.name} for ${order.orderNumber}${providerRef ? ` (ref ${providerRef})` : ''}`,
    changes: { orderId: order.id, amount: payment.amount, source },
  });
  const [cust] = await tx.select({ name: customers.displayName }).from(customers).where(eq(customers.id, order.customerId));
  if (verifyImmediately) {
    await notifyOrderCustomer(tx, order, 'PAYMENT_CONFIRMED', { amount: formatMoney(payment.amount), outstanding: formatMoney(summary.outstanding) });
  } else {
    await notifyStaff(
      tx,
      'payments.verify',
      'STAFF_PAYMENT_SUBMITTED',
      { customerName: cust?.name, amount: formatMoney(payment.amount), orderNumber: order.orderNumber, providerReference: providerRef ?? 'n/a' },
      '/admin/payments?status=PENDING_VERIFICATION',
    );
  }
  return payment;
}

/** Customer declares a payment they made (e.g. Mobile Money reference) — awaits finance verification. */
export async function submitCustomerPayment(tx: Executor, actor: AuthContext, input: PaymentInput) {
  const [o] = await tx.select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, input.orderId));
  if (!o || o.customerId !== actor.customerId) throw notFound('Order');
  return createPayment(tx, actor, input, 'CUSTOMER', false);
}

/** Finance / order staff record a payment they received; verified immediately if they hold payments.verify. */
export async function recordStaffPayment(tx: Executor, actor: AuthContext, input: PaymentInput) {
  return createPayment(tx, actor, input, 'STAFF', actor.permissions.has('payments.verify'));
}

/** Driver records cash collected on delivery — always pending finance verification. */
export async function recordDriverCollection(tx: Executor, actor: AuthContext, input: PaymentInput) {
  return createPayment(tx, actor, input, 'DRIVER', false);
}

export async function verifyPayment(tx: Executor, actor: AuthContext, paymentId: number, notes?: string | null) {
  const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
  if (!p) throw notFound('Payment');
  if (p.status !== 'PENDING_VERIFICATION') throw unprocessable(`Payment is already ${p.status.toLowerCase().replace('_', ' ')}.`, 'ALREADY_PROCESSED');
  const order = await lockOrder(tx, p.orderId);
  const verified = await tx.select({ amount: payments.amount }).from(payments).where(and(eq(payments.orderId, p.orderId), eq(payments.status, 'VERIFIED')));
  const already = verified.reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0);
  try {
    assertNoOverpayment(order.total, (already / 100).toFixed(2), p.amount);
  } catch (e) {
    throw unprocessable((e as Error).message, 'OVERPAYMENT');
  }
  await tx.update(payments).set({ status: 'VERIFIED', verifiedById: actor.user.id, verifiedAt: new Date(), notes: notes ?? p.notes }).where(eq(payments.id, p.id));
  await tx.insert(paymentTransactions).values({ paymentId: p.id, eventType: 'VERIFIED', amount: p.amount, actorId: actor.user.id, notes: notes ?? null });
  const { summary } = await refreshOrderPayment(tx, p.orderId, actor.user.id, `Payment ${p.reference} verified`);
  await audit(tx, actor, {
    action: 'payment.verify',
    entityType: 'payment',
    entityId: p.id,
    summary: `Verified ${p.reference} (${formatMoney(p.amount)}) for ${order.orderNumber}`,
  });
  await notifyOrderCustomer(tx, order, 'PAYMENT_CONFIRMED', { amount: formatMoney(p.amount), outstanding: formatMoney(summary.outstanding) });
}

export async function rejectPayment(tx: Executor, actor: AuthContext, paymentId: number, reason: string) {
  if (!reason?.trim()) throw badRequest('A reason is required.');
  const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
  if (!p) throw notFound('Payment');
  if (p.status !== 'PENDING_VERIFICATION') throw unprocessable('Only payments awaiting verification can be rejected.', 'ALREADY_PROCESSED');
  await tx.update(payments).set({ status: 'FAILED', failureReason: reason, verifiedById: actor.user.id, verifiedAt: new Date() }).where(eq(payments.id, p.id));
  await tx.insert(paymentTransactions).values({ paymentId: p.id, eventType: 'FAILED', amount: p.amount, actorId: actor.user.id, notes: reason });
  const { order } = await refreshOrderPayment(tx, p.orderId, actor.user.id, `Payment ${p.reference} rejected`);
  await audit(tx, actor, { action: 'payment.reject', entityType: 'payment', entityId: p.id, summary: `Rejected ${p.reference}: ${reason}` });
  await notifyOrderCustomer(tx, order, 'PAYMENT_FAILED', { paymentReference: p.reference, reason });
}

export async function refundPayment(tx: Executor, actor: AuthContext, paymentId: number, reason: string) {
  if (!reason?.trim()) throw badRequest('A reason is required.');
  const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
  if (!p) throw notFound('Payment');
  if (p.status !== 'VERIFIED') throw unprocessable('Only verified payments can be refunded.', 'NOT_REFUNDABLE');
  const [o] = await tx.select({ status: orders.status }).from(orders).where(eq(orders.id, p.orderId));
  if (o && !['CANCELLED', 'REJECTED', 'FAILED_DELIVERY'].includes(o.status)) {
    throw unprocessable('Refunds are only recorded for cancelled, rejected or failed orders.', 'NOT_REFUNDABLE');
  }
  await tx.update(payments).set({ status: 'REFUNDED', notes: reason }).where(eq(payments.id, p.id));
  await tx.insert(paymentTransactions).values({ paymentId: p.id, eventType: 'REFUNDED', amount: p.amount, actorId: actor.user.id, notes: reason });
  await refreshOrderPayment(tx, p.orderId, actor.user.id, `Payment ${p.reference} refunded`);
  await audit(tx, actor, { action: 'payment.refund', entityType: 'payment', entityId: p.id, summary: `Refunded ${p.reference} (${formatMoney(p.amount)}): ${reason}` });
}
