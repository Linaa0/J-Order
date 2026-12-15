import { and, eq, inArray } from 'drizzle-orm';
import {
  assertTransition,
  calculateOrderTotals,
  canManuallyTransition,
  canTransition,
  CUSTOMER_CANCELLABLE,
  formatMoney,
  formatWeight,
  haversineKm,
  isInRwanda,
  OrderValidationError,
  timeToMinutes,
  TransitionError,
  type OrderStatus,
  type Permission,
} from '@jgo/shared';
import type { Executor } from '../db/client';
import {
  branches,
  customerAddresses,
  customers,
  deliveryGroupOrders,
  deliveryGroups,
  orderItems,
  orderStatusHistory,
  orders,
  paymentMethods,
  payments,
  products,
  users,
} from '../db/schema';
import { badRequest, forbidden, notFound, unprocessable } from '../lib/errors';
import { addDays, dayOfWeekKey, kigaliMinutesNow, kigaliToday } from '../lib/time';
import type { AuthContext } from '../http/auth';
import { audit } from './audit';
import { assertAvailable, releaseForOrder, reserveForOrder } from './inventory';
import { notifyStaff, notifyUser } from './notifications';
import { nextReference } from './references';
import { getSettings } from './settings';

export type OrderRow = typeof orders.$inferSelect;

export async function recordOrderHistory(
  tx: Executor,
  orderId: number,
  field: 'STATUS' | 'PAYMENT' | 'CLASSIFICATION',
  fromValue: string | null,
  toValue: string,
  actorId: number | null,
  reason?: string | null,
) {
  await tx.insert(orderStatusHistory).values({ orderId, field, fromValue, toValue, actorId, reason: reason ?? null });
}

export async function lockOrder(tx: Executor, orderId: number): Promise<OrderRow> {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
  if (!o) throw notFound('Order');
  return o;
}

async function customerContact(tx: Executor, customerId: number) {
  const [c] = await tx
    .select({ userId: customers.userId, name: customers.displayName, phone: customers.phone, email: customers.email })
    .from(customers)
    .where(eq(customers.id, customerId));
  return c;
}

export async function notifyOrderCustomer(
  tx: Executor,
  order: Pick<OrderRow, 'id' | 'customerId' | 'orderNumber'>,
  event: Parameters<typeof notifyUser>[2],
  vars: Record<string, unknown> = {},
) {
  const c = await customerContact(tx, order.customerId);
  if (!c) return;
  await notifyUser(
    tx,
    c.userId,
    event,
    { orderNumber: order.orderNumber, customerName: c.name, ...vars },
    { link: `/app/orders/${order.id}`, contact: { phone: c.phone, email: c.email } },
  );
}

/* ------------------------------------------------------------- placing */

export interface NewOrderInput {
  items: { productId: number; quantity: number }[];
  addressId?: number | null;
  newAddress?: {
    label: string;
    addressLine: string;
    district?: string | null;
    sector?: string | null;
    landmark?: string | null;
    contactPhone?: string | null;
    latitude: number;
    longitude: number;
    save?: boolean;
  } | null;
  deliveryInstructions?: string | null;
  preferredDate?: string | null;
  preferredWindowStart?: string | null;
  preferredWindowEnd?: string | null;
  paymentMethodId: number;
  idempotencyKey?: string | null;
}

/** Validates the requested delivery date / window against scheduling settings. */
export function validateSchedule(
  date: string | null | undefined,
  start: string | null | undefined,
  end: string | null | undefined,
  scheduling: Awaited<ReturnType<typeof getSettings>>['scheduling'],
  now = new Date(),
) {
  if ((start && !end) || (!start && end)) throw badRequest('Select a complete delivery time window.');
  if (start && end && timeToMinutes(start) >= timeToMinutes(end)) throw badRequest('Delivery window start must be before its end.');
  if (!date) return;
  const today = kigaliToday(now);
  if (date < today) throw badRequest('The preferred delivery date cannot be in the past.');
  if (date > addDays(today, scheduling.maxDaysAhead))
    throw badRequest(`Deliveries can be scheduled at most ${scheduling.maxDaysAhead} days ahead.`);
  const day = scheduling.businessHours[dayOfWeekKey(date)];
  if (day?.closed) throw badRequest('We do not deliver on the selected day. Please choose another date.');
  if (date === today && end) {
    const latestStart = timeToMinutes(end) - scheduling.minLeadTimeHours * 60;
    if (kigaliMinutesNow(now) > latestStart)
      throw badRequest(`Same-day deliveries need at least ${scheduling.minLeadTimeHours} hour(s) notice for the selected window.`);
  }
}

export async function createOrder(tx: Executor, actor: AuthContext, customerId: number, input: NewOrderInput) {
  if (input.idempotencyKey) {
    const [dup] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.idempotencyKey, input.idempotencyKey), eq(orders.customerId, customerId)));
    if (dup) return { order: dup, duplicate: true };
  }
  const settings = await getSettings(tx);
  const [customer] = await tx.select().from(customers).where(eq(customers.id, customerId));
  if (!customer) throw notFound('Customer');
  if (settings.orders.requireVerifiedCustomer && customer.verificationStatus !== 'VERIFIED') {
    throw forbidden('Your account must be verified before you can place orders.');
  }
  if (!input.items?.length) throw badRequest('Add at least one product to your order.');

  // Products: must exist and be orderable
  const productIds = [...new Set(input.items.map((i) => i.productId))];
  const prods = await tx.select().from(products).where(inArray(products.id, productIds));
  const byId = new Map(prods.map((p) => [p.id, p]));
  for (const i of input.items) {
    const p = byId.get(i.productId);
    if (!p || p.status !== 'ACTIVE') throw unprocessable('One of the selected products is no longer available.', 'PRODUCT_UNAVAILABLE');
    if (!Number.isInteger(i.quantity) || i.quantity <= 0) throw badRequest('Quantities must be whole numbers greater than zero.');
    if (i.quantity > settings.orders.maxQuantityPerLine)
      throw badRequest(`The maximum quantity per product is ${settings.orders.maxQuantityPerLine}. Contact us for larger orders.`);
  }

  validateSchedule(input.preferredDate, input.preferredWindowStart, input.preferredWindowEnd, settings.scheduling);

  const [method] = await tx.select().from(paymentMethods).where(eq(paymentMethods.id, input.paymentMethodId));
  if (!method || !method.active) throw badRequest('Select an available payment method.');

  // Delivery address
  let address: {
    id: number | null;
    addressLine: string;
    district: string | null;
    sector: string | null;
    landmark: string | null;
    contactPhone: string | null;
    lat: number;
    lng: number;
  };
  if (input.addressId) {
    const [a] = await tx
      .select()
      .from(customerAddresses)
      .where(and(eq(customerAddresses.id, input.addressId), eq(customerAddresses.customerId, customerId)));
    if (!a || a.archivedAt) throw badRequest('The selected delivery address was not found.');
    address = {
      id: a.id,
      addressLine: a.addressLine,
      district: a.district,
      sector: a.sector,
      landmark: a.landmark,
      contactPhone: a.contactPhone,
      lat: Number(a.latitude),
      lng: Number(a.longitude),
    };
  } else if (input.newAddress) {
    const n = input.newAddress;
    if (!isInRwanda({ lat: n.latitude, lng: n.longitude })) throw badRequest('The delivery pin must be inside Rwanda.');
    let id: number | null = null;
    if (n.save) {
      const [saved] = await tx
        .insert(customerAddresses)
        .values({
          customerId,
          label: n.label,
          addressLine: n.addressLine,
          district: n.district ?? null,
          sector: n.sector ?? null,
          landmark: n.landmark ?? null,
          contactPhone: n.contactPhone ?? null,
          latitude: n.latitude.toFixed(6),
          longitude: n.longitude.toFixed(6),
        })
        .returning();
      id = saved.id;
    }
    address = {
      id,
      addressLine: n.addressLine,
      district: n.district ?? null,
      sector: n.sector ?? null,
      landmark: n.landmark ?? null,
      contactPhone: n.contactPhone ?? null,
      lat: n.latitude,
      lng: n.longitude,
    };
  } else {
    throw badRequest('Choose a delivery address or pin a new location on the map.');
  }

  // Distance from the depot (for per-km fees)
  const [depot] = await tx.select().from(branches).where(and(eq(branches.isDefault, true), eq(branches.active, true)));
  const distanceKm = depot
    ? haversineKm({ lat: Number(depot.latitude), lng: Number(depot.longitude) }, { lat: address.lat, lng: address.lng })
    : null;

  let totals;
  try {
    totals = calculateOrderTotals(
      input.items.map((i) => {
        const p = byId.get(i.productId)!;
        return { productId: p.id, quantity: i.quantity, unitPrice: p.unitPrice, unitWeightKg: p.deliveryWeightKg };
      }),
      settings.deliveryFees,
      distanceKm,
    );
  } catch (e) {
    if (e instanceof OrderValidationError) throw badRequest(e.message);
    throw e;
  }

  await assertAvailable(
    tx,
    totals.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, name: byId.get(l.productId)!.name })),
  );

  const orderNumber = await nextReference(tx, 'order');
  const initialStatus: OrderStatus = settings.orders.autoMoveToReview ? 'UNDER_REVIEW' : 'PENDING';
  const [order] = await tx
    .insert(orders)
    .values({
      orderNumber,
      customerId,
      addressId: address.id,
      deliveryAddressLine: address.addressLine,
      deliveryDistrict: address.district,
      deliverySector: address.sector,
      deliveryLandmark: address.landmark,
      deliveryContactPhone: address.contactPhone ?? customer.phone,
      latitude: address.lat.toFixed(6),
      longitude: address.lng.toFixed(6),
      deliveryInstructions: input.deliveryInstructions ?? null,
      preferredDate: input.preferredDate ?? null,
      preferredWindowStart: input.preferredWindowStart ?? null,
      preferredWindowEnd: input.preferredWindowEnd ?? null,
      paymentMethodId: method.id,
      status: initialStatus,
      paymentStatus: totals.total === '0.00' ? 'PAID' : 'UNPAID',
      totalQuantity: totals.totalQuantity,
      totalWeightKg: totals.totalWeightKg,
      subtotal: totals.subtotal,
      deliveryFee: totals.deliveryFee,
      total: totals.total,
      createdById: actor.user.id,
      idempotencyKey: input.idempotencyKey ?? null,
    })
    .returning();

  await tx.insert(orderItems).values(
    totals.lines.map((l) => {
      const p = byId.get(l.productId)!;
      return {
        orderId: order.id,
        productId: p.id,
        productName: p.name,
        sku: p.sku,
        unitPrice: p.unitPrice,
        unitWeightKg: p.deliveryWeightKg,
        quantity: l.quantity,
        lineTotal: l.lineTotal,
        lineWeightKg: l.lineWeightKg,
      };
    }),
  );

  await recordOrderHistory(tx, order.id, 'STATUS', null, initialStatus, actor.user.id, 'Order submitted');
  await audit(tx, actor, {
    action: 'order.create',
    entityType: 'order',
    entityId: order.id,
    summary: `Order ${orderNumber} ${actor.customerId === customerId ? `placed by ${customer.displayName}` : `taken by ${actor.user.fullName} for ${customer.displayName} (phone / walk-in)`} —${formatMoney(order.total)}, ${formatWeight(order.totalWeightKg)}`,
    changes: { items: totals.lines, total: totals.total },
  });
  await notifyOrderCustomer(tx, order, 'ORDER_RECEIVED', { total: formatMoney(order.total) });
  await notifyStaff(
    tx,
    'orders.review',
    'STAFF_NEW_ORDER',
    { orderNumber, customerName: customer.displayName, total: formatMoney(order.total), weight: formatWeight(order.totalWeightKg) },
    `/admin/orders/${order.id}`,
  );
  return { order, duplicate: false };
}

/* ---------------------------------------------------------- transitions */

const TRANSITION_PERMISSION: Partial<Record<OrderStatus, Permission>> = {
  UNDER_REVIEW: 'orders.review',
  APPROVED: 'orders.review',
  REJECTED: 'orders.review',
  PROCESSING: 'orders.process',
  READY_FOR_DISPATCH: 'orders.process',
  CANCELLED: 'orders.cancel',
};

export async function activeGroupOf(tx: Executor, orderId: number) {
  const [row] = await tx
    .select({ groupId: deliveryGroupOrders.groupId, status: deliveryGroups.status, reference: deliveryGroups.reference, linkId: deliveryGroupOrders.id })
    .from(deliveryGroupOrders)
    .innerJoin(deliveryGroups, eq(deliveryGroups.id, deliveryGroupOrders.groupId))
    .where(and(eq(deliveryGroupOrders.orderId, orderId), eq(deliveryGroupOrders.active, true)));
  return row ?? null;
}

/**
 * Staff-initiated status change. Performs all side effects (stock
 * reservation/release, group removal, notifications) in the caller's transaction.
 */
export async function transitionOrder(
  tx: Executor,
  actor: AuthContext,
  orderId: number,
  to: OrderStatus,
  reason?: string | null,
  hooks: { removeFromGroup?: (tx: Executor, orderId: number, actor: AuthContext, reason: string) => Promise<void> } = {},
) {
  const order = await lockOrder(tx, orderId);
  const perm = TRANSITION_PERMISSION[to];
  if (!perm) throw unprocessable('This status is set automatically by dispatch and delivery operations.', 'INVALID_TRANSITION');
  if (!actor.permissions.has(perm)) throw forbidden(`You are not allowed to set orders to ${to.replace(/_/g, ' ').toLowerCase()}.`);
  if (!canManuallyTransition(order.status, to)) {
    throw unprocessable(
      canTransition(order.status, to)
        ? `This change is made automatically by dispatch / delivery operations.`
        : `An order that is ${order.status.replace(/_/g, ' ').toLowerCase()} cannot be moved to ${to.replace(/_/g, ' ').toLowerCase()}.`,
      'INVALID_TRANSITION',
    );
  }
  const settings = await getSettings(tx);
  const [method] = await tx.select().from(paymentMethods).where(eq(paymentMethods.id, order.paymentMethodId));
  try {
    assertTransition(order.status, to, {
      paymentStatus: order.paymentStatus,
      payOnDelivery: !!method?.payOnDelivery,
      requirePaymentBeforeDispatch: settings.orders.requirePaymentBeforeDispatch,
      reason,
    });
  } catch (e) {
    if (e instanceof TransitionError) throw unprocessable(e.message, e.code);
    throw e;
  }

  const patch: Partial<typeof orders.$inferInsert> = { status: to, updatedAt: new Date() };

  if (to === 'APPROVED') {
    await reserveForOrder(tx, order.id);
    patch.reviewedById = actor.user.id;
    patch.reviewedAt = new Date();
  }
  if (to === 'REJECTED') {
    patch.rejectionReason = reason!.trim();
    patch.reviewedById = actor.user.id;
    patch.reviewedAt = new Date();
  }
  if (to === 'CANCELLED') {
    patch.cancellationReason = reason!.trim();
    const group = await activeGroupOf(tx, order.id);
    if (group) {
      if (group.status !== 'CONFIRMED')
        throw unprocessable(
          `Order is part of ${group.reference}, which already has a truck assigned. Remove it from the delivery first.`,
          'IN_DELIVERY',
        );
      if (!hooks.removeFromGroup) throw unprocessable('Remove the order from its delivery group first.', 'IN_GROUP');
      await hooks.removeFromGroup(tx, order.id, actor, `Order cancelled: ${reason}`);
    }
    await releaseForOrder(tx, order.id);
  }
  if (to === 'READY_FOR_DISPATCH' && order.status === 'FAILED_DELIVERY') {
    patch.classification = 'SINGLE';
  }

  await tx.update(orders).set(patch).where(eq(orders.id, order.id));
  await recordOrderHistory(tx, order.id, 'STATUS', order.status, to, actor.user.id, reason ?? null);
  await audit(tx, actor, {
    action: `order.status.${to.toLowerCase()}`,
    entityType: 'order',
    entityId: order.id,
    summary: `${order.orderNumber}: ${order.status} → ${to}${reason ? ` (${reason})` : ''}`,
    changes: { from: order.status, to, reason: reason ?? null },
  });

  // Notifications
  if (to === 'APPROVED') {
    await notifyOrderCustomer(tx, order, 'ORDER_APPROVED');
    if (order.paymentStatus !== 'PAID' && !method?.payOnDelivery) {
      await notifyOrderCustomer(tx, order, 'PAYMENT_PENDING', { outstanding: formatMoney(String(Number(order.total) - Number(order.amountPaid))) });
    }
  } else if (to === 'REJECTED') {
    await notifyOrderCustomer(tx, order, 'ORDER_REJECTED', { reason });
  } else if (to === 'CANCELLED') {
    await notifyOrderCustomer(tx, order, 'ORDER_CANCELLED', { reason });
    const [verified] = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.orderId, order.id), eq(payments.status, 'VERIFIED')));
    if (verified) {
      await notifyStaff(tx, 'payments.refund', 'PAYMENT_PENDING', { orderNumber: order.orderNumber, outstanding: 'refund review required' }, `/admin/orders/${order.id}`);
    }
  } else if (to === 'PROCESSING' && order.status === 'APPROVED') {
    await notifyOrderCustomer(tx, order, 'PREPARATION_STARTED');
  } else if (to === 'READY_FOR_DISPATCH') {
    await notifyStaff(
      tx,
      'dispatch.view',
      'STAFF_READY_FOR_DISPATCH',
      { orderNumber: order.orderNumber, weight: formatWeight(order.totalWeightKg) },
      '/admin/dispatch',
    );
  }
  const [updated] = await tx.select().from(orders).where(eq(orders.id, order.id));
  return updated;
}

/** System status change used by dispatch / delivery services (validated against the state machine). */
export async function setOrderStatusSystem(
  tx: Executor,
  orderId: number,
  to: OrderStatus,
  actorId: number | null,
  reason?: string | null,
  extra: Partial<typeof orders.$inferInsert> = {},
) {
  const order = await lockOrder(tx, orderId);
  if (order.status === to) return order;
  if (!canTransition(order.status, to)) {
    throw unprocessable(`Order ${order.orderNumber} cannot move from ${order.status} to ${to}.`, 'INVALID_TRANSITION');
  }
  await tx.update(orders).set({ status: to, updatedAt: new Date(), ...extra }).where(eq(orders.id, orderId));
  await recordOrderHistory(tx, orderId, 'STATUS', order.status, to, actorId, reason ?? null);
  return { ...order, status: to };
}

export async function customerCancel(tx: Executor, actor: AuthContext, orderId: number, reason: string) {
  const order = await lockOrder(tx, orderId);
  if (order.customerId !== actor.customerId) throw notFound('Order');
  if (!CUSTOMER_CANCELLABLE.includes(order.status)) {
    throw unprocessable('This order is already being processed. Please contact customer support to cancel it.', 'NOT_CANCELLABLE');
  }
  if (!reason?.trim()) throw badRequest('Please tell us why you are cancelling.');
  await tx
    .update(orders)
    .set({ status: 'CANCELLED', cancellationReason: reason.trim(), updatedAt: new Date() })
    .where(eq(orders.id, order.id));
  await recordOrderHistory(tx, order.id, 'STATUS', order.status, 'CANCELLED', actor.user.id, `Cancelled by customer: ${reason}`);
  await audit(tx, actor, {
    action: 'order.customer_cancel',
    entityType: 'order',
    entityId: order.id,
    summary: `${order.orderNumber} cancelled by customer: ${reason}`,
  });
  await notifyOrderCustomer(tx, order, 'ORDER_CANCELLED', { reason });
}

export async function getUserName(tx: Executor, id: number | null) {
  if (!id) return null;
  const [u] = await tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, id));
  return u?.fullName ?? null;
}
