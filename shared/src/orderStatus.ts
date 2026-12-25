import type { OrderStatus, RoleCode } from './enums';

/**
 * Order flow — one step per person:
 *
 *   NEW ──(Sales: accept + delivery way)──► AWAITING_PAYMENT ──(Finance: payment confirmed)──► READY_AT_STORE
 *    │                                         │                                                  │
 *    │   (already paid when accepted) ─────────┼────────────────────────────────────────────────►│
 *    ▼                                         ▼                                                  ▼
 *  CANCELLED ◄──────────────────────────────────────────────────────────────(Storekeeper: handed to driver)
 *                                                                                                  ▼
 *                                   DELIVERED ◄──(Customer: received)── ON_THE_WAY ──(Customer: problem)──► PROBLEM_REPORTED
 *                                       │                                                                    │
 *                                       └──(Customer: problem, within 7 days)──► PROBLEM_REPORTED ──(Sales)──► RESOLVED
 *                                                                                                  └─(Sales: deliver again)─► READY_AT_STORE
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  NEW: ['AWAITING_PAYMENT', 'READY_AT_STORE', 'CANCELLED'],
  AWAITING_PAYMENT: ['READY_AT_STORE', 'CANCELLED'],
  READY_AT_STORE: ['ON_THE_WAY', 'AWAITING_PAYMENT', 'CANCELLED'],
  ON_THE_WAY: ['DELIVERED', 'PROBLEM_REPORTED'],
  DELIVERED: ['PROBLEM_REPORTED'],
  PROBLEM_REPORTED: ['RESOLVED', 'READY_AT_STORE'],
  RESOLVED: [],
  CANCELLED: [],
};

export const TERMINAL_ORDER_STATUSES: OrderStatus[] = ['DELIVERED', 'RESOLVED', 'CANCELLED'];

/** Orders still moving through the company (used for "open orders" counts). */
export const OPEN_ORDER_STATUSES: OrderStatus[] = ['NEW', 'AWAITING_PAYMENT', 'READY_AT_STORE', 'ON_THE_WAY', 'PROBLEM_REPORTED'];

/** A customer may cancel their own order until sales has accepted it. */
export const CUSTOMER_CANCELLABLE: OrderStatus[] = ['NEW'];

/** Sales may cancel any order that has not left the store. */
export const STAFF_CANCELLABLE: OrderStatus[] = ['NEW', 'AWAITING_PAYMENT', 'READY_AT_STORE'];

/** Statuses that hold stock aside in the store. */
export const RESERVING_STATUSES: OrderStatus[] = ['AWAITING_PAYMENT', 'READY_AT_STORE'];

/** Sales may still change the delivery way while the order is in the store. */
export const DELIVERY_WAY_EDITABLE: OrderStatus[] = ['AWAITING_PAYMENT', 'READY_AT_STORE'];

/** Days after delivery during which a customer can still report a problem. */
export const PROBLEM_REPORT_DAYS = 7;

/** Who the order is waiting for at each stage — shown as "Next: …" everywhere. */
export const STATUS_OWNER: Record<OrderStatus, { role: RoleCode | null; label: string; action: string }> = {
  NEW: { role: 'ORDER_MANAGER', label: 'Sales', action: 'Accept the order and choose the delivery way' },
  AWAITING_PAYMENT: { role: 'FINANCE_OFFICER', label: 'Finance', action: 'Confirm the payment' },
  READY_AT_STORE: { role: 'INVENTORY_MANAGER', label: 'Storekeeper', action: 'Hand the gas to a driver' },
  ON_THE_WAY: { role: 'CUSTOMER', label: 'Customer', action: 'Confirm receipt or report a problem' },
  DELIVERED: { role: null, label: '', action: 'Completed' },
  PROBLEM_REPORTED: { role: 'ORDER_MANAGER', label: 'Sales', action: 'Follow up the problem' },
  RESOLVED: { role: null, label: '', action: 'Closed' },
  CANCELLED: { role: null, label: '', action: 'Cancelled' },
};

/** The five steps shown on progress bars. */
export const ORDER_STEPS: { status: OrderStatus; customerLabel: string; staffLabel: string }[] = [
  { status: 'NEW', customerLabel: 'Order placed', staffLabel: 'Sales' },
  { status: 'AWAITING_PAYMENT', customerLabel: 'Accepted', staffLabel: 'Finance' },
  { status: 'READY_AT_STORE', customerLabel: 'Payment confirmed', staffLabel: 'Store' },
  { status: 'ON_THE_WAY', customerLabel: 'On the way', staffLabel: 'On the way' },
  { status: 'DELIVERED', customerLabel: 'Received', staffLabel: 'Received' },
];

/** Index of the step an order has reached (problem/resolved count as delivered-stage). */
export function stepIndex(status: OrderStatus): number {
  if (status === 'PROBLEM_REPORTED' || status === 'RESOLVED') return 4;
  return Math.max(0, ORDER_STEPS.findIndex((s) => s.status === status));
}

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

export class TransitionError extends Error {
  constructor(message: string, public readonly code = 'INVALID_TRANSITION') {
    super(message);
  }
}

const human = (s: OrderStatus) => s.replace(/_/g, ' ').toLowerCase();

export function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (from === to) throw new TransitionError(`The order is already ${human(to)}.`);
  if (!canTransition(from, to)) throw new TransitionError(`An order that is ${human(from)} cannot be moved to ${human(to)}.`);
}
