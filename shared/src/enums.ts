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

export const ROLE_LABELS: Record<RoleCode, string> = {
  SUPER_ADMIN: 'Super Administrator',
  ORDER_MANAGER: 'Order Management Staff',
  DISPATCHER: 'Dispatcher',
  DRIVER: 'Driver',
  FINANCE_OFFICER: 'Finance Officer',
  INVENTORY_MANAGER: 'Inventory Manager',
  CUSTOMER: 'Customer',
};

/** Order lifecycle status. Payment status is a separate field (see PAYMENT_STATUSES). */
export const ORDER_STATUSES = [
  'PENDING',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'PROCESSING',
  'READY_FOR_DISPATCH',
  'ASSIGNED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'FAILED_DELIVERY',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: 'Pending',
  UNDER_REVIEW: 'Under Review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  PROCESSING: 'Processing',
  READY_FOR_DISPATCH: 'Ready for Dispatch',
  ASSIGNED: 'Assigned',
  OUT_FOR_DELIVERY: 'Out for Delivery',
  DELIVERED: 'Delivered',
  FAILED_DELIVERY: 'Failed Delivery',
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
  UNPAID: 'Awaiting Payment',
  PENDING_VERIFICATION: 'Pending Verification',
  PARTIALLY_PAID: 'Partially Paid',
  PAID: 'Paid',
  REFUNDED: 'Refunded',
};

/** Status of an individual payment record (transaction). */
export const PAYMENT_RECORD_STATUSES = ['PENDING_VERIFICATION', 'VERIFIED', 'FAILED', 'REFUNDED'] as const;
export type PaymentRecordStatus = (typeof PAYMENT_RECORD_STATUSES)[number];

export const PAYMENT_RECORD_STATUS_LABELS: Record<PaymentRecordStatus, string> = {
  PENDING_VERIFICATION: 'Pending Verification',
  VERIFIED: 'Verified',
  FAILED: 'Failed',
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

export const DELIVERY_CLASSIFICATIONS = ['SINGLE', 'GROUPED'] as const;
export type DeliveryClassification = (typeof DELIVERY_CLASSIFICATIONS)[number];

export const CUSTOMER_TYPES = ['INDIVIDUAL', 'BUSINESS'] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const VERIFICATION_STATUSES = ['UNVERIFIED', 'VERIFIED'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const PRODUCT_STATUSES = ['ACTIVE', 'INACTIVE', 'DISCONTINUED'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const GROUP_STATUSES = ['CONFIRMED', 'PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;
export type GroupStatus = (typeof GROUP_STATUSES)[number];
export const GROUP_STATUS_LABELS: Record<GroupStatus, string> = {
  CONFIRMED: 'Confirmed',
  PLANNED: 'Planned',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Dissolved',
};
export const ACTIVE_GROUP_STATUSES: GroupStatus[] = ['CONFIRMED', 'PLANNED', 'IN_PROGRESS'];

export const DELIVERY_STATUSES = [
  'AWAITING_DRIVER',
  'SCHEDULED',
  'IN_PROGRESS',
  'COMPLETED',
  'PARTIALLY_COMPLETED',
  'CANCELLED',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  AWAITING_DRIVER: 'Awaiting Driver',
  SCHEDULED: 'Scheduled',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  PARTIALLY_COMPLETED: 'Partially Completed',
  CANCELLED: 'Cancelled',
};
/** A truck or driver may hold at most one delivery in any of these statuses. */
export const OPEN_DELIVERY_STATUSES: DeliveryStatus[] = ['AWAITING_DRIVER', 'SCHEDULED', 'IN_PROGRESS'];

export const STOP_STATUSES = ['PENDING', 'ARRIVED', 'DELIVERED', 'FAILED', 'REMOVED'] as const;
export type StopStatus = (typeof STOP_STATUSES)[number];
export const STOP_STATUS_LABELS: Record<StopStatus, string> = {
  PENDING: 'Pending',
  ARRIVED: 'Arrived',
  DELIVERED: 'Delivered',
  FAILED: 'Failed',
  REMOVED: 'Removed',
};

export const TRUCK_OPERATIONAL_STATUSES = ['ACTIVE', 'INACTIVE', 'RETIRED'] as const;
export type TruckOperationalStatus = (typeof TRUCK_OPERATIONAL_STATUSES)[number];
export const TRUCK_MAINTENANCE_STATUSES = ['OK', 'DUE', 'IN_MAINTENANCE'] as const;
export type TruckMaintenanceStatus = (typeof TRUCK_MAINTENANCE_STATUSES)[number];

export const DRIVER_STATUSES = ['AVAILABLE', 'OFF_DUTY', 'SUSPENDED'] as const;
export type DriverStatus = (typeof DRIVER_STATUSES)[number];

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

export const FAILURE_REASONS = [
  'CUSTOMER_UNAVAILABLE',
  'WRONG_ADDRESS',
  'ACCESS_BLOCKED',
  'CUSTOMER_REFUSED',
  'PAYMENT_NOT_AVAILABLE',
  'VEHICLE_PROBLEM',
  'SAFETY_CONCERN',
  'OTHER',
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];
export const FAILURE_REASON_LABELS: Record<FailureReason, string> = {
  CUSTOMER_UNAVAILABLE: 'Customer unavailable',
  WRONG_ADDRESS: 'Wrong or unreachable address',
  ACCESS_BLOCKED: 'Road / site access blocked',
  CUSTOMER_REFUSED: 'Customer refused delivery',
  PAYMENT_NOT_AVAILABLE: 'Payment not available on delivery',
  VEHICLE_PROBLEM: 'Vehicle problem',
  SAFETY_CONCERN: 'Safety concern',
  OTHER: 'Other',
};

export const ISSUE_CATEGORIES = ['VEHICLE', 'ROAD', 'CUSTOMER', 'PRODUCT', 'SAFETY', 'OTHER'] as const;
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];

export const NOTIFICATION_EVENTS = [
  'ORDER_RECEIVED',
  'ORDER_APPROVED',
  'ORDER_REJECTED',
  'ORDER_CANCELLED',
  'PAYMENT_PENDING',
  'PAYMENT_CONFIRMED',
  'PAYMENT_FAILED',
  'PREPARATION_STARTED',
  'DELIVERY_SCHEDULED',
  'DRIVER_ASSIGNED',
  'DELIVERY_STARTED',
  'DELIVERY_COMPLETED',
  'DELIVERY_FAILED',
  // staff alerts
  'STAFF_NEW_ORDER',
  'STAFF_PAYMENT_SUBMITTED',
  'STAFF_READY_FOR_DISPATCH',
  'STAFF_LOW_STOCK',
  'STAFF_TRUCK_UNAVAILABLE',
  'STAFF_DELIVERY_FAILED',
  'STAFF_DELIVERY_ISSUE',
  'DRIVER_TRIP_ASSIGNED',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

export const NOTIFICATION_CHANNELS = ['IN_APP', 'SMS', 'EMAIL', 'WHATSAPP'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const ROUTE_SOURCES = ['ROAD', 'STRAIGHT_LINE'] as const;
export type RouteSource = (typeof ROUTE_SOURCES)[number];
