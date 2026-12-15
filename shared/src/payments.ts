import type { PaymentRecordStatus, PaymentStatus } from './enums';
import { fromCents, toCents } from './money';

export interface PaymentLike {
  amount: string;
  status: PaymentRecordStatus;
}

export interface PaymentSummary {
  total: string;
  amountPaid: string; // verified, net of refunds
  pendingAmount: string; // awaiting verification
  outstanding: string; // never negative
  status: PaymentStatus;
}

/**
 * Derives an order's payment status from its payment records.
 * Only VERIFIED payments count as paid. REFUNDED records are money that was
 * received and later returned, so they do not count either.
 */
export function summarizePayments(orderTotal: string, payments: PaymentLike[]): PaymentSummary {
  const totalC = toCents(orderTotal);
  const paidC = payments.filter((p) => p.status === 'VERIFIED').reduce((s, p) => s + toCents(p.amount), 0);
  const pendingC = payments
    .filter((p) => p.status === 'PENDING_VERIFICATION')
    .reduce((s, p) => s + toCents(p.amount), 0);
  const refundedAny = payments.some((p) => p.status === 'REFUNDED');

  let status: PaymentStatus;
  if (paidC >= totalC && totalC > 0) status = 'PAID';
  else if (totalC === 0) status = 'PAID';
  else if (refundedAny && paidC === 0 && pendingC === 0) status = 'REFUNDED';
  else if (pendingC > 0) status = 'PENDING_VERIFICATION';
  else if (paidC > 0) status = 'PARTIALLY_PAID';
  else status = 'UNPAID';

  return {
    total: fromCents(totalC),
    amountPaid: fromCents(paidC),
    pendingAmount: fromCents(pendingC),
    outstanding: fromCents(Math.max(0, totalC - paidC)),
    status,
  };
}

/** Throws if verifying `amount` would push verified payments beyond the order total. */
export function assertNoOverpayment(orderTotal: string, alreadyVerified: string, amount: string): void {
  if (toCents(amount) <= 0) throw new Error('Payment amount must be greater than zero.');
  if (toCents(alreadyVerified) + toCents(amount) > toCents(orderTotal)) {
    throw new Error(
      `This payment would exceed the order total. Outstanding balance is ${fromCents(toCents(orderTotal) - toCents(alreadyVerified))}.`,
    );
  }
}
