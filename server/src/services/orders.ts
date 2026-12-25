import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  areaFor,
  assertTransition,
  calculateOrderTotals,
  CUSTOMER_CANCELLABLE,
  DELIVERY_AREA_LABELS,
  DELIVERY_WAY_EDITABLE,
  findWay,
  formatMoney,
  formatWeight,
  haversineKm,
  isInRwanda,
  OrderValidationError,
  PROBLEM_CATEGORY_LABELS,
  PROBLEM_REPORT_DAYS,
  STAFF_CANCELLABLE,
  timeToMinutes,
  TransitionError,
  type DeliveryArea,
  type DeliveryWayCode,
  type OrderStatus,
  type ProblemCategory,
} from '@jgo/shared';
import type { Executor } from '../db/client';
import {
  branches,
  customerAddresses,
  customers,
  orderItems,
  orderProblems,
  orderStatusHistory,
  orders,
  paymentMethods,
  payments,
  products,
  users,
} from '../db/schema';
import { badRequest, forbidden, notFound, unprocessable } from '../lib/errors';
import { notifyIfTripReady, removeFromTrip } from './store';
import { addDays, dayOfWeekKey, kigaliMinutesNow, kigaliToday } from '../lib/time';
import type { AuthContext } from '../http/auth';
import { audit } from './audit';
import { assertAvailable, releaseForOrder, reserveForOrder, returnForOrder } from './inventory';
import { notifyStaff, notifyUser } from './notifications';
import { nextReference } from './references';
import { getSettings } from './settings';

export type OrderRow = typeof orders.$inferSelect;

export async function recordOrderHistory(
  tx: Executor,
  orderId: number,
  field: 'STATUS' | 'PAYMENT' | 'CLASSIFICATION' | 'DELIVERY_WAY',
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
  const initialStatus: OrderStatus = 'NEW';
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
      deliveryArea: areaFor(address.district, address.lat, address.lng),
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
    'orders.accept',
    'STAFF_NEW_ORDER',
    { orderNumber, customerName: customer.displayName, total: formatMoney(order.total), weight: formatWeight(order.totalWeightKg) },
    `/admin/orders/${order.id}`,
  );
  return { order, duplicate: false };
}

/* ------------------------------------------------------------- the flow */

function check(from: OrderStatus, to: OrderStatus) {
  try {
    assertTransition(from, to);
  } catch (e) {
    if (e instanceof TransitionError) throw unprocessable(e.message, e.code);
    throw e;
  }
}

/** Moves an order to a new status and writes its history line. */
async function moveTo(
  tx: Executor,
  order: OrderRow,
  to: OrderStatus,
  actorId: number | null,
  reason: string | null,
  extra: Partial<typeof orders.$inferInsert> = {},
) {
  check(order.status, to);
  await tx.update(orders).set({ status: to, updatedAt: new Date(), ...extra }).where(eq(orders.id, order.id));
  await recordOrderHistory(tx, order.id, 'STATUS', order.status, to, actorId, reason);
}

/** Checks that a delivery way exists, is active and serves the order's area. */
async function validateWay(tx: Executor, area: DeliveryArea, code: DeliveryWayCode) {
  const settings = await getSettings(tx);
  const way = findWay(settings.deliveryWays, code);
  if (!way || !way.active) throw badRequest('Choose one of the available delivery ways.');
  if (way.area !== area)
    throw badRequest(`${way.label} only delivers ${way.area === 'KIGALI' ? 'in Kigali' : 'outside Kigali'}. Choose a delivery way for ${DELIVERY_AREA_LABELS[area]}.`);
  return way;
}

/**
 * Sales accepts a new order and chooses how it will travel. Stock is set
 * aside. If the order is already paid it goes straight to the store,
 * otherwise Finance is asked to confirm payment.
 */
export async function acceptOrder(tx: Executor, actor: AuthContext, orderId: number, input: { deliveryArea: DeliveryArea; deliveryWay: DeliveryWayCode }) {
  const order = await lockOrder(tx, orderId);
  if (order.status !== 'NEW') throw unprocessable('This order has already been accepted or closed.', 'INVALID_TRANSITION');
  const way = await validateWay(tx, input.deliveryArea, input.deliveryWay);
  await reserveForOrder(tx, order.id);
  const paid = order.paymentStatus === 'PAID';
  const to: OrderStatus = paid ? 'READY_AT_STORE' : 'AWAITING_PAYMENT';
  await moveTo(tx, order, to, actor.user.id, `Accepted — ${way.label}, ${DELIVERY_AREA_LABELS[input.deliveryArea]}`, {
    deliveryArea: input.deliveryArea,
    deliveryWay: way.code,
    reviewedById: actor.user.id,
    reviewedAt: new Date(),
  });
  await recordOrderHistory(tx, order.id, 'DELIVERY_WAY', null, way.code, actor.user.id, null);
  await audit(tx, actor, {
    action: 'order.accept',
    entityType: 'order',
    entityId: order.id,
    summary: `${order.orderNumber} accepted by ${actor.user.fullName}: ${way.label} (${DELIVERY_AREA_LABELS[input.deliveryArea]})`,
  });
  await notifyOrderCustomer(tx, order, 'ORDER_ACCEPTED', { outstanding: formatMoney(String(Number(order.total) - Number(order.amountPaid))) });
  if (!paid) {
    await notifyStaff(tx, 'payments.verify', 'STAFF_PAYMENT_TO_CHECK', { orderNumber: order.orderNumber, total: formatMoney(order.total) }, `/admin/orders/${order.id}`);
  }
  return to;
}

/** Sales changes the delivery way while the order is still in the store. */
export async function changeDeliveryWay(tx: Executor, actor: AuthContext, orderId: number, input: { deliveryArea: DeliveryArea; deliveryWay: DeliveryWayCode }) {
  const order = await lockOrder(tx, orderId);
  if (!DELIVERY_WAY_EDITABLE.includes(order.status))
    throw unprocessable('The delivery way can only be changed while the order is still in the store.', 'NOT_EDITABLE');
  const way = await validateWay(tx, input.deliveryArea, input.deliveryWay);
  if (way.code === order.deliveryWay && input.deliveryArea === order.deliveryArea) return;
  // A trip holds one delivery way, so an order that changes way leaves its planned trip.
  if (order.handoverId && way.code !== order.deliveryWay) await removeFromTrip(tx, actor, order.id, 'Delivery way changed');
  await tx.update(orders).set({ deliveryArea: input.deliveryArea, deliveryWay: way.code, updatedAt: new Date() }).where(eq(orders.id, order.id));
  await recordOrderHistory(tx, order.id, 'DELIVERY_WAY', order.deliveryWay, way.code, actor.user.id, null);
  await audit(tx, actor, {
    action: 'order.delivery_way',
    entityType: 'order',
    entityId: order.id,
    summary: `${order.orderNumber}: delivery way changed to ${way.label} (${DELIVERY_AREA_LABELS[input.deliveryArea]})`,
    changes: { from: order.deliveryWay, to: way.code },
  });
}

/** Sales cancels an order that has not left the store. Reserved stock is released. */
export async function cancelOrder(tx: Executor, actor: AuthContext, orderId: number, reason: string) {
  const order = await lockOrder(tx, orderId);
  if (!reason?.trim()) throw badRequest('Give a reason for cancelling.');
  if (!STAFF_CANCELLABLE.includes(order.status))
    throw unprocessable('Only orders that have not left the store can be cancelled.', 'NOT_CANCELLABLE');
  if (order.handoverId) await removeFromTrip(tx, actor, order.id, 'Order cancelled');
  await releaseForOrder(tx, order.id);
  await moveTo(tx, order, 'CANCELLED', actor.user.id, reason.trim(), { cancellationReason: reason.trim() });
  await audit(tx, actor, { action: 'order.cancel', entityType: 'order', entityId: order.id, summary: `${order.orderNumber} cancelled: ${reason}` });
  await notifyOrderCustomer(tx, order, 'ORDER_CANCELLED', { reason });
  const [verified] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.orderId, order.id), eq(payments.status, 'VERIFIED')));
  if (verified) {
    await notifyStaff(tx, 'payments.refund', 'STAFF_PAYMENT_TO_CHECK', { orderNumber: order.orderNumber, total: 'refund needed (order cancelled)' }, `/admin/orders/${order.id}`);
  }
}

/**
 * Keeps the order in step with its payment: once Finance has confirmed full
 * payment it moves to the store; if a confirmed payment is later reversed it
 * goes back to Finance. Called whenever the payment status changes.
 */
export async function syncOrderWithPayment(tx: Executor, orderId: number, actorId: number | null) {
  const order = await lockOrder(tx, orderId);
  if (order.status === 'AWAITING_PAYMENT' && order.paymentStatus === 'PAID') {
    await moveTo(tx, order, 'READY_AT_STORE', actorId, 'Payment confirmed by Finance');
    await notifyOrderCustomer(tx, order, 'ORDER_READY');
    await notifyIfTripReady(tx, order.handoverId);
  } else if (order.status === 'READY_AT_STORE' && order.paymentStatus !== 'PAID') {
    await moveTo(tx, order, 'AWAITING_PAYMENT', actorId, 'Payment no longer confirmed');
  }
}

/** A customer cancels their own order before Sales has accepted it. */
export async function customerCancel(tx: Executor, actor: AuthContext, orderId: number, reason: string) {
  const order = await lockOrder(tx, orderId);
  if (order.customerId !== actor.customerId) throw notFound('Order');
  if (!CUSTOMER_CANCELLABLE.includes(order.status)) {
    throw unprocessable('Our sales team has already accepted this order. Call us to cancel it.', 'NOT_CANCELLABLE');
  }
  if (!reason?.trim()) throw badRequest('Please tell us why you are cancelling.');
  await moveTo(tx, order, 'CANCELLED', actor.user.id, `Cancelled by customer: ${reason.trim()}`, { cancellationReason: reason.trim() });
  await audit(tx, actor, { action: 'order.customer_cancel', entityType: 'order', entityId: order.id, summary: `${order.orderNumber} cancelled by customer: ${reason}` });
  await notifyOrderCustomer(tx, order, 'ORDER_CANCELLED', { reason });
}

/** The customer (or Sales, on their behalf) confirms the gas arrived as expected. */
export async function confirmReceived(tx: Executor, actor: AuthContext, orderId: number, onBehalf: boolean) {
  const order = await lockOrder(tx, orderId);
  if (!onBehalf && order.customerId !== actor.customerId) throw notFound('Order');
  if (order.status !== 'ON_THE_WAY') throw unprocessable('Only orders on the way can be confirmed as received.', 'INVALID_TRANSITION');
  await moveTo(tx, order, 'DELIVERED', actor.user.id, onBehalf ? `Receipt confirmed by ${actor.user.fullName} for the customer` : 'Received — confirmed by customer', {
    deliveredAt: new Date(),
  });
  await audit(tx, actor, {
    action: 'order.received',
    entityType: 'order',
    entityId: order.id,
    summary: `${order.orderNumber} received${onBehalf ? ` (confirmed by ${actor.user.fullName} for the customer)` : ''}`,
  });
  if (onBehalf) await notifyOrderCustomer(tx, order, 'ORDER_DELIVERED');
}

/** The customer reports a problem; it goes to Sales. */
export async function reportProblem(
  tx: Executor,
  actor: AuthContext,
  orderId: number,
  input: { category: ProblemCategory; description: string },
  onBehalf = false,
) {
  const order = await lockOrder(tx, orderId);
  if (!onBehalf && order.customerId !== actor.customerId) throw notFound('Order');
  if (!input.description?.trim()) throw badRequest('Describe the problem so our team can help.');
  if (order.status === 'DELIVERED') {
    const since = order.deliveredAt ? (Date.now() - order.deliveredAt.getTime()) / 86_400_000 : 0;
    if (since > PROBLEM_REPORT_DAYS)
      throw unprocessable(`Problems can be reported up to ${PROBLEM_REPORT_DAYS} days after delivery. Please call us.`, 'TOO_LATE');
  } else if (order.status !== 'ON_THE_WAY') {
    throw unprocessable(
      order.status === 'PROBLEM_REPORTED' ? 'A problem is already open for this order. Our sales team will contact you.' : 'Problems can be reported once your gas has left the store.',
      'INVALID_TRANSITION',
    );
  }
  await tx.insert(orderProblems).values({ orderId: order.id, category: input.category, description: input.description.trim(), reportedById: actor.user.id });
  await moveTo(tx, order, 'PROBLEM_REPORTED', actor.user.id, `${PROBLEM_CATEGORY_LABELS[input.category]}: ${input.description.trim()}`);
  await audit(tx, actor, {
    action: 'order.problem',
    entityType: 'order',
    entityId: order.id,
    summary: `${order.orderNumber}: problem reported — ${PROBLEM_CATEGORY_LABELS[input.category]}`,
  });
  const c = await customerContact(tx, order.customerId);
  await notifyStaff(
    tx,
    'orders.problems',
    'STAFF_PROBLEM_REPORTED',
    { orderNumber: order.orderNumber, customerName: c?.name, category: PROBLEM_CATEGORY_LABELS[input.category], categoryCode: input.category, description: input.description.trim() },
    `/admin/orders/${order.id}`,
  );
}

/**
 * Sales closes a reported problem: either it is solved, or the order goes
 * back to the store to be delivered again (stock is set aside again; if the
 * first cylinders came back they are returned to stock).
 */
export async function resolveProblem(
  tx: Executor,
  actor: AuthContext,
  orderId: number,
  input: { outcome: 'RESOLVED' | 'REDELIVER'; resolution: string; cylindersReturned?: boolean },
) {
  const order = await lockOrder(tx, orderId);
  if (order.status !== 'PROBLEM_REPORTED') throw unprocessable('This order has no open problem.', 'INVALID_TRANSITION');
  if (!input.resolution?.trim()) throw badRequest('Write what was done, so the customer and the team can see it.');
  const [problem] = await tx
    .select()
    .from(orderProblems)
    .where(and(eq(orderProblems.orderId, order.id), sql`${orderProblems.resolvedAt} is null`))
    .orderBy(desc(orderProblems.id))
    .limit(1);
  if (problem) {
    await tx
      .update(orderProblems)
      .set({ outcome: input.outcome, resolution: input.resolution.trim(), resolvedById: actor.user.id, resolvedAt: new Date() })
      .where(eq(orderProblems.id, problem.id));
  }
  if (input.outcome === 'RESOLVED') {
    await moveTo(tx, order, 'RESOLVED', actor.user.id, input.resolution.trim());
    await notifyOrderCustomer(tx, order, 'PROBLEM_RESOLVED', { resolution: input.resolution.trim() });
  } else {
    if (input.cylindersReturned) await returnForOrder(tx, order.id, actor.user.id, `Returned from ${order.orderNumber} before delivering again`);
    await reserveForOrder(tx, order.id);
    await moveTo(tx, order, 'READY_AT_STORE', actor.user.id, `Deliver again: ${input.resolution.trim()}`, { handoverId: null, deliveredAt: null });
    await notifyOrderCustomer(tx, order, 'ORDER_REDELIVERY', { resolution: input.resolution.trim() });
    const settings = await getSettings(tx);
    await notifyStaff(
      tx,
      'orders.accept',
      'STAFF_ORDER_TO_PLAN',
      { orderNumber: order.orderNumber, way: findWay(settings.deliveryWays, order.deliveryWay)?.label ?? '—', weight: formatWeight(order.totalWeightKg) },
      '/admin/sales?tab=trips',
    );
  }
  await audit(tx, actor, {
    action: 'order.problem_resolved',
    entityType: 'order',
    entityId: order.id,
    summary: `${order.orderNumber}: ${input.outcome === 'RESOLVED' ? 'problem resolved' : 'sent back to the store to deliver again'} — ${input.resolution.trim()}`,
  });
}

export async function getUserName(tx: Executor, id: number | null) {
  if (!id) return null;
  const [u] = await tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, id));
  return u?.fullName ?? null;
}
