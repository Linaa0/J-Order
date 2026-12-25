import { sql, type SQL } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
  customType,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  CUSTOMER_TYPES,
  DELIVERY_AREAS,
  DELIVERY_WAY_CODES,
  PROBLEM_CATEGORIES,
  INVENTORY_MOVEMENT_TYPES,
  ORDER_STATUSES,
  PAYMENT_METHOD_KINDS,
  PAYMENT_RECORD_STATUSES,
  PAYMENT_STATUSES,
  PRODUCT_STATUSES,
  RESERVATION_STATUSES,
  type CustomerType,
  type DeliveryArea,
  type DeliveryWayCode,
  type ProblemCategory,
  type InventoryMovementType,
  type OrderStatus,
  type PaymentMethodKind,
  type PaymentRecordStatus,
  type PaymentStatus,
  type ProductStatus,
  type ReservationStatus,
  type VerificationStatus,
} from '@jgo/shared';

/* ------------------------------------------------------------------ helpers */

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () => ts('updated_at').notNull().defaultNow();
const money = (name: string) => numeric(name, { precision: 14, scale: 2 });
const weight = (name: string) => numeric(name, { precision: 12, scale: 3 });
const coord = (name: string) => numeric(name, { precision: 9, scale: 6 });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** CHECK (col IN (...)) built from the shared enum lists. */
function inList(col: AnyPgColumn, values: readonly string[]): SQL {
  return sql`${col} in (${sql.join(
    values.map((v) => sql.raw(`'${v}'`)),
    sql`, `,
  )})`;
}


/* ---------------------------------------------------------- access control */

export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 40 }).notNull().unique(),
  name: varchar('name', { length: 100 }).notNull(),
  description: text('description'),
  isSystem: boolean('is_system').notNull().default(false),
  isStaff: boolean('is_staff').notNull().default(true),
  createdAt: createdAt(),
});

export const permissions = pgTable('permissions', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 80 }).notNull().unique(),
  description: text('description').notNull(),
  module: varchar('module', { length: 60 }).notNull(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: integer('role_id').notNull().references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: integer('permission_id').notNull().references(() => permissions.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionId] })],
);

export const branches = pgTable('branches', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 120 }).notNull().unique(),
  address: text('address').notNull(),
  latitude: coord('latitude').notNull(),
  longitude: coord('longitude').notNull(),
  phone: varchar('phone', { length: 30 }),
  isDefault: boolean('is_default').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('branches_single_default').on(t.isDefault).where(sql`${t.isDefault} = true`)]);

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    email: varchar('email', { length: 160 }).notNull(),
    phone: varchar('phone', { length: 30 }),
    fullName: varchar('full_name', { length: 160 }).notNull(),
    passwordHash: text('password_hash').notNull(),
    roleId: integer('role_id').notNull().references(() => roles.id),
    branchId: integer('branch_id').references(() => branches.id),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE').$type<'ACTIVE' | 'SUSPENDED'>(),
    emailVerifiedAt: ts('email_verified_at'),
    /** Set when the person proved they own the phone number with a code. */
    phoneVerifiedAt: ts('phone_verified_at'),
    lastLoginAt: ts('last_login_at'),
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    lockedUntil: ts('locked_until'),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    /** Language for screens and messages: en, rw (Kinyarwanda), fr, sw (Kiswahili). */
    language: varchar('language', { length: 5 }).notNull().default('en').$type<'en' | 'rw' | 'fr' | 'sw'>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('users_language_ck', inList(t.language, ['en', 'rw', 'fr', 'sw'])),
    uniqueIndex('users_email_lower_uq').on(sql`lower(${t.email})`),
    uniqueIndex('users_phone_uq').on(t.phone).where(sql`${t.phone} is not null`),
    check('users_status_ck', inList(t.status, ['ACTIVE', 'SUSPENDED'])),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: varchar('id', { length: 64 }).primaryKey(), // sha256(token) — the raw token only lives in the cookie
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    expiresAt: ts('expires_at').notNull(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    revokedAt: ts('revoked_at'),
    ip: varchar('ip', { length: 64 }),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const verificationTokens = pgTable(
  'verification_tokens',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    purpose: varchar('purpose', { length: 30 }).notNull().$type<'EMAIL_VERIFY' | 'PASSWORD_RESET' | 'PHONE_RESET'>(),
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    createdAt: createdAt(),
  },
  (t) => [index('verification_tokens_user_idx').on(t.userId, t.purpose)],
);

/* ---------------------------------------------------------------- customers */

export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().unique().references(() => users.id),
    customerType: varchar('customer_type', { length: 20 }).notNull().$type<CustomerType>(),
    displayName: varchar('display_name', { length: 200 }).notNull(), // full name or business name
    contactPerson: varchar('contact_person', { length: 160 }),
    phone: varchar('phone', { length: 30 }).notNull(),
    email: varchar('email', { length: 160 }).notNull(),
    tin: varchar('tin', { length: 20 }),
    purchaseCode: varchar('purchase_code', { length: 50 }),
    verificationStatus: varchar('verification_status', { length: 20 }).notNull().default('UNVERIFIED').$type<VerificationStatus>(),
    verifiedById: integer('verified_by_id').references(() => users.id),
    verifiedAt: ts('verified_at'),
    internalNotes: text('internal_notes'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('customers_tin_idx').on(t.tin),
    index('customers_purchase_code_idx').on(t.purchaseCode),
    index('customers_name_idx').on(sql`lower(${t.displayName})`),
    check('customers_type_ck', inList(t.customerType, CUSTOMER_TYPES)),
    check('customers_verification_ck', inList(t.verificationStatus, ['UNVERIFIED', 'VERIFIED'])),
  ],
);

export const customerAddresses = pgTable(
  'customer_addresses',
  {
    id: serial('id').primaryKey(),
    customerId: integer('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
    label: varchar('label', { length: 60 }).notNull(),
    addressLine: text('address_line').notNull(),
    district: varchar('district', { length: 80 }),
    sector: varchar('sector', { length: 80 }),
    landmark: text('landmark'),
    contactPhone: varchar('contact_phone', { length: 30 }),
    latitude: coord('latitude').notNull(),
    longitude: coord('longitude').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    archivedAt: ts('archived_at'),
    createdAt: createdAt(),
  },
  (t) => [index('customer_addresses_customer_idx').on(t.customerId)],
);

/* --------------------------------------------------------- products & stock */

export const productCategories = pgTable('product_categories', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull().unique(),
  description: text('description'),
  sortOrder: integer('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

export const products = pgTable(
  'products',
  {
    id: serial('id').primaryKey(),
    sku: varchar('sku', { length: 40 }).notNull().unique(),
    name: varchar('name', { length: 160 }).notNull(),
    categoryId: integer('category_id').notNull().references(() => productCategories.id),
    cylinderSizeKg: weight('cylinder_size_kg').notNull(), // LPG content
    deliveryWeightKg: weight('delivery_weight_kg').notNull(), // actual gross weight carried per unit
    unitPrice: money('unit_price').notNull(),
    description: text('description'),
    imagePath: text('image_path'),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE').$type<ProductStatus>(),
    lowStockThreshold: integer('low_stock_threshold').notNull().default(20),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('products_price_ck', sql`${t.unitPrice} >= 0`),
    check('products_weight_ck', sql`${t.deliveryWeightKg} > 0 and ${t.cylinderSizeKg} > 0`),
    check('products_status_ck', inList(t.status, PRODUCT_STATUSES)),
  ],
);

export const productPriceHistory = pgTable('product_price_history', {
  id: serial('id').primaryKey(),
  productId: integer('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  oldPrice: money('old_price'),
  newPrice: money('new_price').notNull(),
  changedById: integer('changed_by_id').references(() => users.id),
  createdAt: createdAt(),
});

export const inventory = pgTable(
  'inventory',
  {
    productId: integer('product_id').primaryKey().references(() => products.id, { onDelete: 'cascade' }),
    physicalQty: integer('physical_qty').notNull().default(0),
    reservedQty: integer('reserved_qty').notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('inventory_nonneg_ck', sql`${t.physicalQty} >= 0 and ${t.reservedQty} >= 0`),
    check('inventory_reserved_ck', sql`${t.reservedQty} <= ${t.physicalQty}`),
  ],
);

export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: serial('id').primaryKey(),
    productId: integer('product_id').notNull().references(() => products.id),
    movementType: varchar('movement_type', { length: 20 }).notNull().$type<InventoryMovementType>(),
    quantityDelta: integer('quantity_delta').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    referenceType: varchar('reference_type', { length: 30 }),
    referenceId: integer('reference_id'),
    reason: text('reason'),
    supplierReference: varchar('supplier_reference', { length: 80 }),
    actorId: integer('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('inventory_movements_product_idx').on(t.productId, t.createdAt),
    check('inventory_movements_type_ck', inList(t.movementType, INVENTORY_MOVEMENT_TYPES)),
    check('inventory_movements_delta_ck', sql`${t.quantityDelta} <> 0`),
    // A stock reservation can only ever be taken out of the store once
    // (reference_type 'STOCK_RESERVATION'; older rows used 'ORDER_ITEM').
    uniqueIndex('inventory_movements_delivery_once_uq')
      .on(t.productId, t.referenceType, t.referenceId)
      .where(sql`movement_type = 'DELIVERY'`),
  ],
);

/* ---------------------------------------------------------------- payments */

export const paymentMethods = pgTable(
  'payment_methods',
  {
    id: serial('id').primaryKey(),
    code: varchar('code', { length: 40 }).notNull().unique(),
    name: varchar('name', { length: 100 }).notNull(),
    kind: varchar('kind', { length: 20 }).notNull().$type<PaymentMethodKind>(),
    instructions: text('instructions'),
    payOnDelivery: boolean('pay_on_delivery').notNull().default(false),
    requiresReference: boolean('requires_reference').notNull().default(true),
    /** Integration key for an automated provider; null = manual verification. */
    providerKey: varchar('provider_key', { length: 40 }),
    active: boolean('active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [check('payment_methods_kind_ck', inList(t.kind, PAYMENT_METHOD_KINDS))],
);

/* ------------------------------------------------------------------ orders */

/** Atomic per-year counters for human-readable references (UPDATE … RETURNING). */
export const counters = pgTable(
  'counters',
  {
    name: varchar('name', { length: 30 }).notNull(),
    year: integer('year').notNull(),
    value: integer('value').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.name, t.year] })],
);

export const orders = pgTable(
  'orders',
  {
    id: serial('id').primaryKey(),
    orderNumber: varchar('order_number', { length: 30 }).notNull().unique(),
    customerId: integer('customer_id').notNull().references(() => customers.id),
    addressId: integer('address_id').references(() => customerAddresses.id),
    // Delivery address snapshot (addresses can be edited later; orders keep what was ordered)
    deliveryAddressLine: text('delivery_address_line').notNull(),
    deliveryDistrict: varchar('delivery_district', { length: 80 }),
    deliverySector: varchar('delivery_sector', { length: 80 }),
    deliveryLandmark: text('delivery_landmark'),
    deliveryContactPhone: varchar('delivery_contact_phone', { length: 30 }),
    latitude: coord('latitude').notNull(),
    longitude: coord('longitude').notNull(),
    deliveryInstructions: text('delivery_instructions'),
    preferredDate: date('preferred_date', { mode: 'string' }),
    preferredWindowStart: varchar('preferred_window_start', { length: 5 }),
    preferredWindowEnd: varchar('preferred_window_end', { length: 5 }),
    paymentMethodId: integer('payment_method_id').notNull().references(() => paymentMethods.id),
    status: varchar('status', { length: 30 }).notNull().default('NEW').$type<OrderStatus>(),
    paymentStatus: varchar('payment_status', { length: 30 }).notNull().default('UNPAID').$type<PaymentStatus>(),
    /** Kigali or outside Kigali — worked out from the address, confirmed by Sales. */
    deliveryArea: varchar('delivery_area', { length: 10 }).notNull().default('KIGALI').$type<DeliveryArea>(),
    /** First Cycle / First Truck / Second Truck — chosen by Sales when accepting the order. */
    deliveryWay: varchar('delivery_way', { length: 20 }).$type<DeliveryWayCode>(),
    /** The storekeeper's handover that sent this order out (latest one if it was delivered again). */
    handoverId: integer('handover_id').references(() => handovers.id),
    totalQuantity: integer('total_quantity').notNull(),
    totalWeightKg: weight('total_weight_kg').notNull(),
    subtotal: money('subtotal').notNull(),
    deliveryFee: money('delivery_fee').notNull().default('0'),
    total: money('total').notNull(),
    amountPaid: money('amount_paid').notNull().default('0'),
    rejectionReason: text('rejection_reason'),
    cancellationReason: text('cancellation_reason'),
    reviewedById: integer('reviewed_by_id').references(() => users.id),
    reviewedAt: ts('reviewed_at'),
    deliveredAt: ts('delivered_at'),
    /** When the customer sent this order to the company on WhatsApp. */
    whatsappSentAt: ts('whatsapp_sent_at'),
    createdById: integer('created_by_id').references(() => users.id),
    idempotencyKey: varchar('idempotency_key', { length: 80 }).unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('orders_status_idx').on(t.status),
    index('orders_payment_status_idx').on(t.paymentStatus),
    index('orders_customer_idx').on(t.customerId),
    index('orders_created_idx').on(t.createdAt),
    index('orders_preferred_date_idx').on(t.preferredDate),
    index('orders_handover_idx').on(t.handoverId),
    check('orders_delivery_area_ck', inList(t.deliveryArea, DELIVERY_AREAS)),
    check('orders_delivery_way_ck', sql`${t.deliveryWay} is null or ${inList(t.deliveryWay, DELIVERY_WAY_CODES)}`),
    check('orders_status_ck', inList(t.status, ORDER_STATUSES)),
    check('orders_payment_status_ck', inList(t.paymentStatus, PAYMENT_STATUSES)),
    check('orders_amounts_ck', sql`${t.total} >= 0 and ${t.amountPaid} >= 0 and ${t.amountPaid} <= ${t.total}`),
    check('orders_qty_ck', sql`${t.totalQuantity} > 0`),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    productId: integer('product_id').notNull().references(() => products.id),
    productName: varchar('product_name', { length: 160 }).notNull(),
    sku: varchar('sku', { length: 40 }).notNull(),
    unitPrice: money('unit_price').notNull(),
    unitWeightKg: weight('unit_weight_kg').notNull(),
    quantity: integer('quantity').notNull(),
    lineTotal: money('line_total').notNull(),
    lineWeightKg: weight('line_weight_kg').notNull(),
  },
  (t) => [
    uniqueIndex('order_items_order_product_uq').on(t.orderId, t.productId),
    check('order_items_qty_ck', sql`${t.quantity} > 0`),
  ],
);

export const orderStatusHistory = pgTable(
  'order_status_history',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    field: varchar('field', { length: 20 }).notNull().$type<'STATUS' | 'PAYMENT' | 'CLASSIFICATION' | 'DELIVERY_WAY'>(),
    fromValue: varchar('from_value', { length: 30 }),
    toValue: varchar('to_value', { length: 30 }).notNull(),
    actorId: integer('actor_id').references(() => users.id),
    reason: text('reason'),
    createdAt: createdAt(),
  },
  (t) => [index('order_status_history_order_idx').on(t.orderId, t.createdAt)],
);

export const orderNotes = pgTable('order_notes', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  authorId: integer('author_id').notNull().references(() => users.id),
  body: text('body').notNull(),
  createdAt: createdAt(),
});

export const stockReservations = pgTable(
  'stock_reservations',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id').notNull().references(() => orders.id),
    orderItemId: integer('order_item_id').notNull().references(() => orderItems.id),
    productId: integer('product_id').notNull().references(() => products.id),
    quantity: integer('quantity').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE').$type<ReservationStatus>(),
    createdAt: createdAt(),
    releasedAt: ts('released_at'),
    consumedAt: ts('consumed_at'),
  },
  (t) => [
    index('stock_reservations_product_idx').on(t.productId, t.status),
    // One active reservation per order line; a line delivered again gets a new one.
    uniqueIndex('stock_reservations_active_item_uq').on(t.orderItemId).where(sql`status = 'ACTIVE'`),
    check('stock_reservations_qty_ck', sql`${t.quantity} > 0`),
    check('stock_reservations_status_ck', inList(t.status, RESERVATION_STATUSES)),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    reference: varchar('reference', { length: 30 }).notNull().unique(),
    orderId: integer('order_id').notNull().references(() => orders.id),
    customerId: integer('customer_id').notNull().references(() => customers.id),
    methodId: integer('method_id').notNull().references(() => paymentMethods.id),
    amount: money('amount').notNull(),
    providerReference: varchar('provider_reference', { length: 100 }),
    payerPhone: varchar('payer_phone', { length: 30 }),
    status: varchar('status', { length: 30 }).notNull().default('PENDING_VERIFICATION').$type<PaymentRecordStatus>(),
    paidAt: ts('paid_at').notNull().defaultNow(),
    submittedById: integer('submitted_by_id').references(() => users.id),
    source: varchar('source', { length: 20 }).notNull().default('CUSTOMER').$type<'CUSTOMER' | 'STAFF' | 'DRIVER' | 'PROVIDER'>(),
    verifiedById: integer('verified_by_id').references(() => users.id),
    verifiedAt: ts('verified_at'),
    failureReason: text('failure_reason'),
    notes: text('notes'),
    idempotencyKey: varchar('idempotency_key', { length: 80 }).unique(),
    createdAt: createdAt(),
  },
  (t) => [
    index('payments_order_idx').on(t.orderId),
    index('payments_status_idx').on(t.status),
    check('payments_amount_ck', sql`${t.amount} > 0`),
    check('payments_status_ck', inList(t.status, PAYMENT_RECORD_STATUSES)),
    // The same provider transaction can't be recorded twice (failed attempts excluded).
    uniqueIndex('payments_provider_ref_uq')
      .on(t.methodId, t.providerReference)
      .where(sql`provider_reference is not null and status <> 'FAILED'`),
  ],
);

/** Immutable event log for each payment (submitted, verified, failed, refunded). */
export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: serial('id').primaryKey(),
    paymentId: integer('payment_id').notNull().references(() => payments.id, { onDelete: 'cascade' }),
    eventType: varchar('event_type', { length: 20 }).notNull().$type<'SUBMITTED' | 'VERIFIED' | 'FAILED' | 'REFUNDED'>(),
    amount: money('amount').notNull(),
    actorId: integer('actor_id').references(() => users.id),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('payment_transactions_payment_idx').on(t.paymentId)],
);

/* ------------------------------------------------------------ store handovers */

/**
 * A storekeeper giving one or more paid orders to a driver. There are no
 * driver accounts: the storekeeper records who took the gas and on which
 * delivery way.
 */
/**
 * A trip: orders of one delivery way that leave together. Sales plans it
 * (PLANNED); the storekeeper records the driver and hands it over
 * (HANDED_OVER) once every order in it is paid.
 */
export const handovers = pgTable(
  'handovers',
  {
    id: serial('id').primaryKey(),
    reference: varchar('reference', { length: 30 }).notNull().unique(),
    status: varchar('status', { length: 20 }).notNull().default('HANDED_OVER').$type<'PLANNED' | 'HANDED_OVER'>(),
    deliveryWay: varchar('delivery_way', { length: 20 }).notNull().$type<DeliveryWayCode>(),
    driverName: varchar('driver_name', { length: 120 }),
    driverPhone: varchar('driver_phone', { length: 30 }),
    vehiclePlate: varchar('vehicle_plate', { length: 30 }),
    notes: text('notes'),
    orderCount: integer('order_count').notNull(),
    totalWeightKg: weight('total_weight_kg').notNull(),
    /** Trips the vehicle needs for this load (more than one when over its maximum). */
    trips: integer('trips').notNull().default(1),
    /** Sent below the delivery way's minimum load (Sales' decision). */
    specialCase: boolean('special_case').notNull().default(false),
    plannedById: integer('planned_by_id').references(() => users.id),
    handedOverById: integer('handed_over_by_id').references(() => users.id),
    handedOverAt: ts('handed_over_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('handovers_created_idx').on(t.createdAt),
    index('handovers_status_idx').on(t.status),
    check('handovers_way_ck', inList(t.deliveryWay, DELIVERY_WAY_CODES)),
    check('handovers_status_ck', inList(t.status, ['PLANNED', 'HANDED_OVER'])),
    check('handovers_counts_ck', sql`${t.orderCount} >= 0 and ${t.trips} > 0`),
    check(
      'handovers_driver_ck',
      sql`${t.status} = 'PLANNED' or (${t.driverName} is not null and ${t.driverPhone} is not null and ${t.handedOverById} is not null and ${t.handedOverAt} is not null)`,
    ),
  ],
);

/** A problem a customer reported after their gas left the store, and how Sales closed it. */
export const orderProblems = pgTable(
  'order_problems',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    category: varchar('category', { length: 30 }).notNull().$type<ProblemCategory>(),
    description: text('description').notNull(),
    reportedById: integer('reported_by_id').notNull().references(() => users.id),
    createdAt: createdAt(),
    outcome: varchar('outcome', { length: 20 }).$type<'RESOLVED' | 'REDELIVER'>(),
    resolution: text('resolution'),
    resolvedById: integer('resolved_by_id').references(() => users.id),
    resolvedAt: ts('resolved_at'),
  },
  (t) => [
    index('order_problems_order_idx').on(t.orderId),
    check('order_problems_category_ck', inList(t.category, PROBLEM_CATEGORIES)),
    check('order_problems_outcome_ck', sql`${t.outcome} is null or ${t.outcome} in ('RESOLVED', 'REDELIVER')`),
  ],
);

/* ------------------------------------------------------------ notifications */

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    event: varchar('event', { length: 40 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    body: text('body').notNull(),
    link: text('link'),
    severity: varchar('severity', { length: 10 }).notNull().default('info').$type<'info' | 'success' | 'warning' | 'error'>(),
    readAt: ts('read_at'),
    createdAt: createdAt(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.readAt, t.createdAt)],
);

export const notificationTemplates = pgTable(
  'notification_templates',
  {
    id: serial('id').primaryKey(),
    event: varchar('event', { length: 40 }).notNull(),
    channel: varchar('channel', { length: 20 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    body: text('body').notNull(),
    active: boolean('active').notNull().default(true),
    updatedById: integer('updated_by_id').references(() => users.id),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('notification_templates_event_channel_uq').on(t.event, t.channel)],
);

/** Outbound SMS / e-mail / WhatsApp messages and their delivery outcome. */
export const outboundMessages = pgTable('outbound_messages', {
  id: serial('id').primaryKey(),
  channel: varchar('channel', { length: 20 }).notNull(),
  recipient: varchar('recipient', { length: 160 }).notNull(),
  subject: varchar('subject', { length: 200 }),
  body: text('body').notNull(),
  status: varchar('status', { length: 30 }).notNull().$type<'QUEUED' | 'SENT' | 'FAILED' | 'SKIPPED' | 'NOT_CONFIGURED'>(),
  error: text('error'),
  event: varchar('event', { length: 40 }),
  createdAt: createdAt(),
}, (t) => [index('outbound_messages_status_idx').on(t.status)]);

/* ------------------------------------------------------------ audit/settings */

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    actorId: integer('actor_id').references(() => users.id),
    actorRole: varchar('actor_role', { length: 40 }),
    action: varchar('action', { length: 60 }).notNull(),
    entityType: varchar('entity_type', { length: 40 }).notNull(),
    entityId: varchar('entity_id', { length: 40 }),
    summary: text('summary').notNull(),
    changes: jsonb('changes').$type<Record<string, unknown> | null>(),
    ip: varchar('ip', { length: 64 }),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_logs_entity_idx').on(t.entityType, t.entityId),
    index('audit_logs_actor_idx').on(t.actorId),
    index('audit_logs_created_idx').on(t.createdAt),
  ],
);

export const companySettings = pgTable('company_settings', {
  key: varchar('key', { length: 40 }).primaryKey(),
  value: jsonb('value').notNull(),
  updatedById: integer('updated_by_id').references(() => users.id),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------------------ phone codes */

/** One-time codes that prove a new customer owns the phone number they sign up with. */
export const phoneVerifications = pgTable(
  'phone_verifications',
  {
    id: serial('id').primaryKey(),
    phone: varchar('phone', { length: 20 }).notNull(),
    purpose: varchar('purpose', { length: 20 }).notNull().$type<'SIGNUP'>(),
    codeHash: varchar('code_hash', { length: 64 }).notNull(),
    channel: varchar('channel', { length: 12 }).notNull().$type<'WHATSAPP' | 'SMS' | 'DEV'>(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: ts('expires_at').notNull(),
    verifiedAt: ts('verified_at'),
    /** Hash of the one-time proof handed to the browser after a correct code. */
    proofHash: varchar('proof_hash', { length: 64 }),
    consumedAt: ts('consumed_at'),
    ip: varchar('ip', { length: 64 }),
    createdAt: createdAt(),
  },
  (t) => [index('phone_verifications_phone_idx').on(t.phone, t.createdAt), index('phone_verifications_ip_idx').on(t.ip, t.createdAt)],
);

/* ------------------------------------------------------------------ files */

/**
 * Uploaded images (product photos, branding) kept in the database. Used on
 * serverless hosting (Vercel), where the disk is not kept between requests.
 */
export const storedFiles = pgTable('stored_files', {
  path: varchar('path', { length: 200 }).primaryKey(),
  mimeType: varchar('mime_type', { length: 40 }).notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  data: bytea('data').notNull(),
  createdAt: createdAt(),
});
