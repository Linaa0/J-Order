/**
 * Central enumerations shared by the API and the web client.
 * Values are persisted in the database, so never rename an existing value —
 * add a new one and migrate instead.
 */

export const ROLE_CODES = [
  'SUPER_ADMIN',
  'ORDER_MANAGER',
  'DISPATCHER',
  'DRIVER',
  'FINANCE_OFFICER',
  'INVENTORY_MANAGER',
  'CUSTOMER',
] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

/**
 * The company works with four staff roles: Administrator, Sales Officer,
 * Finance Officer and Storekeeper. DISPATCHER and DRIVER remain only so older
 * databases stay valid; they are not offered anywhere in the app.
 */
export const ROLE_LABELS: Record<RoleCode, string> = {
  SUPER_ADMIN: 'Administrator',
  ORDER_MANAGER: 'Sales Officer',
  DISPATCHER: 'Dispatcher (not used)',
  DRIVER: 'Driver (not used)',
  FINANCE_OFFICER: 'Finance Officer',
  INVENTORY_MANAGER: 'Storekeeper',
  CUSTOMER: 'Customer',
};

/**
 * Order stages, one per person in the company's flow:
 *   NEW               customer placed it, waiting for a Sales Officer
 *   AWAITING_PAYMENT  sales accepted it and chose the delivery way; Finance must confirm payment
 *   READY_AT_STORE    paid; the Storekeeper hands it to a driver
 *   ON_THE_WAY        handed to a driver; the customer confirms receipt or reports a problem
 *   DELIVERED         the customer (or sales, on their behalf) confirmed receipt
 *   PROBLEM_REPORTED  the customer reported a problem; Sales follows up
 *   RESOLVED          sales closed the problem
 *   CANCELLED
 */
export const ORDER_STATUSES = [
  'NEW',
  'AWAITING_PAYMENT',
  'READY_AT_STORE',
  'ON_THE_WAY',
  'DELIVERED',
  'PROBLEM_REPORTED',
  'RESOLVED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: 'Waiting for sales',
  AWAITING_PAYMENT: 'Waiting for payment check',
  READY_AT_STORE: 'Ready at store',
  ON_THE_WAY: 'On the way',
  DELIVERED: 'Delivered',
  PROBLEM_REPORTED: 'Problem reported',
  RESOLVED: 'Problem resolved',
  CANCELLED: 'Cancelled',
};

/** The same stages in the customer's words. */
export const CUSTOMER_STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: 'Order placed',
  AWAITING_PAYMENT: 'Accepted, waiting for payment',
  READY_AT_STORE: 'Paid, ready at our store',
  ON_THE_WAY: 'On the way',
  DELIVERED: 'Received',
  PROBLEM_REPORTED: 'Problem reported',
  RESOLVED: 'Problem resolved',
  CANCELLED: 'Cancelled',
};

/** Order-level payment status, derived from verified payment records. */
export const PAYMENT_STATUSES = [
  'UNPAID',
  'PENDING_VERIFICATION',
  'PARTIALLY_PAID',
  'PAID',
  'REFUNDED',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  UNPAID: 'Not paid',
  PENDING_VERIFICATION: 'Payment to confirm',
  PARTIALLY_PAID: 'Partly paid',
  PAID: 'Paid',
  REFUNDED: 'Refunded',
};

/** Status of an individual payment record (transaction). */
export const PAYMENT_RECORD_STATUSES = ['PENDING_VERIFICATION', 'VERIFIED', 'FAILED', 'REFUNDED'] as const;
export type PaymentRecordStatus = (typeof PAYMENT_RECORD_STATUSES)[number];

export const PAYMENT_RECORD_STATUS_LABELS: Record<PaymentRecordStatus, string> = {
  PENDING_VERIFICATION: 'To confirm',
  VERIFIED: 'Confirmed',
  FAILED: 'Rejected',
  REFUNDED: 'Refunded',
};

export const PAYMENT_METHOD_KINDS = ['MOBILE_MONEY', 'BANK_TRANSFER', 'CASH', 'OTHER'] as const;
export type PaymentMethodKind = (typeof PAYMENT_METHOD_KINDS)[number];
export const PAYMENT_METHOD_KIND_LABELS: Record<PaymentMethodKind, string> = {
  MOBILE_MONEY: 'Mobile Money',
  BANK_TRANSFER: 'Bank Transfer',
  CASH: 'Cash',
  OTHER: 'Other',
};

export const CUSTOMER_TYPES = ['INDIVIDUAL', 'BUSINESS'] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const VERIFICATION_STATUSES = ['UNVERIFIED', 'VERIFIED'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const PRODUCT_STATUSES = ['ACTIVE', 'INACTIVE', 'DISCONTINUED'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const INVENTORY_MOVEMENT_TYPES = [
  'RECEIPT',
  'DELIVERY',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
  'RETURN',
] as const;
export type InventoryMovementType = (typeof INVENTORY_MOVEMENT_TYPES)[number];
export const INVENTORY_MOVEMENT_LABELS: Record<InventoryMovementType, string> = {
  RECEIPT: 'Stock received',
  DELIVERY: 'Delivered to customer',
  ADJUSTMENT_IN: 'Adjustment (+)',
  ADJUSTMENT_OUT: 'Adjustment (−)',
  RETURN: 'Customer return',
};

export const RESERVATION_STATUSES = ['ACTIVE', 'RELEASED', 'CONSUMED'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** What a customer can report after their gas was handed to a driver. */
export const PROBLEM_CATEGORIES = ['NOT_RECEIVED', 'WRONG_ITEMS', 'DAMAGED_OR_LEAKING', 'LATE', 'OTHER'] as const;
export type ProblemCategory = (typeof PROBLEM_CATEGORIES)[number];
export const PROBLEM_CATEGORY_LABELS: Record<ProblemCategory, string> = {
  NOT_RECEIVED: 'I did not receive it',
  WRONG_ITEMS: 'Wrong cylinders or quantity',
  DAMAGED_OR_LEAKING: 'Damaged or leaking cylinder',
  LATE: 'Delivery is very late',
  OTHER: 'Something else',
};

export const NOTIFICATION_EVENTS = [
  'ORDER_RECEIVED',
  'ORDER_ACCEPTED',
  'ORDER_CANCELLED',
  'PAYMENT_CONFIRMED',
  'PAYMENT_FAILED',
  'ORDER_READY',
  'ORDER_ON_THE_WAY',
  'ORDER_DELIVERED',
  'PROBLEM_RESOLVED',
  'ORDER_REDELIVERY',
  // staff alerts
  'STAFF_NEW_ORDER',
  'STAFF_PAYMENT_TO_CHECK',
  'STAFF_READY_FOR_HANDOVER',
  'STAFF_ORDER_TO_PLAN',
  'STAFF_PROBLEM_REPORTED',
  'STAFF_LOW_STOCK',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

export const NOTIFICATION_CHANNELS = ['IN_APP', 'SMS', 'EMAIL', 'WHATSAPP'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
