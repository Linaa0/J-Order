import type { OrderStatus, PaymentStatus } from './enums';

/**
 * Order lifecycle state machine.
 *
 *  PENDING ─► UNDER_REVIEW ─► APPROVED ─► PROCESSING ─► READY_FOR_DISPATCH ─► ASSIGNED ─► OUT_FOR_DELIVERY ─► DELIVERED
 *     │            │             │            │                ▲   │              │                 │
 *     └──► REJECTED ◄┘            └──► CANCELLED ◄──────────────┼───┘              │                 └─► FAILED_DELIVERY
 *                                                                └──────────────────┘ (unassigned)           │
 *                                                                ▲──────────────────────────────────────────┘ (rescheduled)
 *
 * Terminal statuses: DELIVERED, REJECTED, CANCELLED.
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['READY_FOR_DISPATCH', 'CANCELLED'],
  READY_FOR_DISPATCH: ['ASSIGNED', 'PROCESSING', 'CANCELLED'],
  ASSIGNED: ['OUT_FOR_DELIVERY', 'READY_FOR_DISPATCH'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'FAILED_DELIVERY'],
  FAILED_DELIVERY: ['READY_FOR_DISPATCH', 'CANCELLED'],
  DELIVERED: [],
  REJECTED: [],
  CANCELLED: [],
};

export const TERMINAL_ORDER_STATUSES: OrderStatus[] = ['DELIVERED', 'REJECTED', 'CANCELLED'];

/**
 * Transitions staff can trigger directly from the order screen. The remaining
 * transitions (ASSIGNED, OUT_FOR_DELIVERY, DELIVERED, FAILED_DELIVERY, and
 * ASSIGNED → READY_FOR_DISPATCH) are performed only by the dispatch and
 * delivery services so they stay consistent with trips and stops.
 */
export const MANUAL_ORDER_TRANSITIONS: Partial<Record<OrderStatus, OrderStatus[]>> = {
  PENDING: ['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['READY_FOR_DISPATCH', 'CANCELLED'],
  READY_FOR_DISPATCH: ['PROCESSING', 'CANCELLED'],
  FAILED_DELIVERY: ['READY_FOR_DISPATCH', 'CANCELLED'],
};

/** Statuses from which a customer may cancel their own order. */
export const CUSTOMER_CANCELLABLE: OrderStatus[] = ['PENDING', 'UNDER_REVIEW'];

/** Orders the grouping engine and dispatchers may plan into deliveries. */
export const DISPATCH_PLANNABLE_STATUSES: OrderStatus[] = ['APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH'];

/** Orders that may actually be loaded onto a truck (a delivery created). */
export const DISPATCHABLE_STATUSES: OrderStatus[] = ['READY_FOR_DISPATCH'];

/** Statuses that hold a stock reservation. */
export const RESERVING_STATUSES: OrderStatus[] = [
  'APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH', 'ASSIGNED', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY',
];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

export function canManuallyTransition(from: OrderStatus, to: OrderStatus): boolean {
  return (MANUAL_ORDER_TRANSITIONS[from] ?? []).includes(to);
}

export interface TransitionContext {
  paymentStatus: PaymentStatus;
  /** True when the order's payment method allows paying on delivery (e.g. cash). */
  payOnDelivery: boolean;
  /** Company policy: orders must be fully paid before they can be dispatched (pay-on-delivery excepted). */
  requirePaymentBeforeDispatch: boolean;
  reason?: string | null;
}

export class TransitionError extends Error {
  constructor(message: string, public readonly code = 'INVALID_TRANSITION') {
    super(message);
  }
}

/**
 * Validates a transition including its business guards. Throws a
 * TransitionError describing why the transition is not allowed.
 */
export function assertTransition(from: OrderStatus, to: OrderStatus, ctx: TransitionContext): void {
  if (from === to) throw new TransitionError(`Order is already ${to}.`);
  if (!canTransition(from, to)) {
    throw new TransitionError(`An order cannot move from ${from} to ${to}.`);
  }
  if ((to === 'REJECTED' || to === 'CANCELLED') && !ctx.reason?.trim()) {
    throw new TransitionError(`A reason is required to mark an order as ${to.toLowerCase()}.`, 'REASON_REQUIRED');
  }
  if (to === 'READY_FOR_DISPATCH' && ctx.requirePaymentBeforeDispatch && !ctx.payOnDelivery) {
    if (ctx.paymentStatus !== 'PAID') {
      throw new TransitionError(
        'This order must be fully paid and verified before it can be released for dispatch.',
        'PAYMENT_REQUIRED',
      );
    }
  }
  if (ctx.paymentStatus === 'REFUNDED' && !['CANCELLED', 'REJECTED'].includes(to)) {
    throw new TransitionError('A refunded order can only be cancelled.', 'REFUNDED');
  }
}
