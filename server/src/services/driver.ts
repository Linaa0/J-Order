import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { FAILURE_REASON_LABELS, formatMoney, type FailureReason } from '@jgo/shared';
import type { Executor } from '../db/client';
import {
  customers,
  deliveries,
  deliveryGroupOrders,
  deliveryGroups,
  deliveryIssues,
  deliveryStops,
  driverLocations,
  orderItems,
  orders,
  paymentMethods,
  trucks,
} from '../db/schema';
import { badRequest, forbidden, notFound, unprocessable } from '../lib/errors';
import { saveDataUrlImage } from '../lib/uploads';
import type { AuthContext } from '../http/auth';
import { audit } from './audit';
import { lockDelivery, recordDeliveryHistory } from './dispatch';
import { consumeForOrder } from './inventory';
import { notifyStaff } from './notifications';
import { notifyOrderCustomer, setOrderStatusSystem } from './orders';
import { recordDriverCollection } from './payments';

async function ownDelivery(tx: Executor, actor: AuthContext, deliveryId: number) {
  const d = await lockDelivery(tx, deliveryId);
  if (!actor.driverId || d.driverId !== actor.driverId) throw notFound('Trip');
  return d;
}

export async function listDriverTrips(tx: Executor, driverId: number) {
  const rows = await tx
    .select({ delivery: deliveries, truck: trucks, groupRef: deliveryGroups.reference })
    .from(deliveries)
    .innerJoin(trucks, eq(trucks.id, deliveries.truckId))
    .leftJoin(deliveryGroups, eq(deliveryGroups.id, deliveries.groupId))
    .where(eq(deliveries.driverId, driverId))
    .orderBy(desc(deliveries.plannedDate), desc(deliveries.id))
    .limit(50);
  const ids = rows.map((r) => r.delivery.id);
  const stops = ids.length
    ? await tx.select({ deliveryId: deliveryStops.deliveryId, status: deliveryStops.status }).from(deliveryStops).where(inArray(deliveryStops.deliveryId, ids))
    : [];
  return rows.map((r) => {
    const s = stops.filter((x) => x.deliveryId === r.delivery.id && x.status !== 'REMOVED');
    return {
      ...r.delivery,
      routeGeometry: undefined,
      truck: { code: r.truck.code, registrationNumber: r.truck.registrationNumber, capacityKg: r.truck.capacityKg },
      groupReference: r.groupRef,
      stopCount: s.length,
      completedStops: s.filter((x) => x.status === 'DELIVERED' || x.status === 'FAILED').length,
    };
  });
}

/** Full trip detail for the assigned driver — only the information needed to deliver. */
export async function getDriverTrip(tx: Executor, actor: AuthContext, deliveryId: number) {
  const [d] = await tx.select().from(deliveries).where(eq(deliveries.id, deliveryId));
  if (!d || d.driverId !== actor.driverId) throw notFound('Trip');
  const [truck] = await tx.select().from(trucks).where(eq(trucks.id, d.truckId));
  const stopRows = await tx
    .select({
      stop: deliveryStops,
      order: {
        id: orders.id,
        orderNumber: orders.orderNumber,
        addressLine: orders.deliveryAddressLine,
        district: orders.deliveryDistrict,
        sector: orders.deliverySector,
        landmark: orders.deliveryLandmark,
        contactPhone: orders.deliveryContactPhone,
        instructions: orders.deliveryInstructions,
        latitude: orders.latitude,
        longitude: orders.longitude,
        windowStart: orders.preferredWindowStart,
        windowEnd: orders.preferredWindowEnd,
        total: orders.total,
        amountPaid: orders.amountPaid,
        paymentStatus: orders.paymentStatus,
        totalWeightKg: orders.totalWeightKg,
        totalQuantity: orders.totalQuantity,
      },
      customerName: customers.displayName,
      payOnDelivery: paymentMethods.payOnDelivery,
      paymentMethod: paymentMethods.name,
    })
    .from(deliveryStops)
    .innerJoin(orders, eq(orders.id, deliveryStops.orderId))
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .innerJoin(paymentMethods, eq(paymentMethods.id, orders.paymentMethodId))
    .where(eq(deliveryStops.deliveryId, d.id))
    .orderBy(asc(deliveryStops.sequence));
  const orderIds = stopRows.map((s) => s.order.id);
  const items = orderIds.length
    ? await tx
        .select({ orderId: orderItems.orderId, name: orderItems.productName, quantity: orderItems.quantity })
        .from(orderItems)
        .where(inArray(orderItems.orderId, orderIds))
    : [];
  return {
    ...d,
    truck: truck && { code: truck.code, registrationNumber: truck.registrationNumber, capacityKg: truck.capacityKg },
    stops: stopRows
      .filter((s) => s.stop.status !== 'REMOVED')
      .map((s) => ({
        ...s.stop,
        order: { ...s.order, outstanding: (Number(s.order.total) - Number(s.order.amountPaid)).toFixed(2) },
        customerName: s.customerName,
        payOnDelivery: s.payOnDelivery,
        paymentMethod: s.paymentMethod,
        items: items.filter((i) => i.orderId === s.order.id),
      })),
  };
}

export async function startTrip(tx: Executor, actor: AuthContext, deliveryId: number, coords?: { lat: number; lng: number } | null) {
  const d = await ownDelivery(tx, actor, deliveryId);
  if (d.status === 'IN_PROGRESS') return; // idempotent (offline replays)
  if (d.status !== 'SCHEDULED') throw unprocessable('Only scheduled trips can be started.', 'DELIVERY_STATE');
  const [truck] = await tx.select().from(trucks).where(eq(trucks.id, d.truckId));
  if (!truck || truck.operationalStatus !== 'ACTIVE' || truck.maintenanceStatus === 'IN_MAINTENANCE')
    throw unprocessable('The assigned truck is not available. Contact dispatch.', 'TRUCK_UNAVAILABLE');
  await tx.update(deliveries).set({ status: 'IN_PROGRESS', startedAt: new Date(), updatedAt: new Date() }).where(eq(deliveries.id, d.id));
  const stops = await tx.select().from(deliveryStops).where(and(eq(deliveryStops.deliveryId, d.id), eq(deliveryStops.active, true)));
  for (const s of stops) await setOrderStatusSystem(tx, s.orderId, 'OUT_FOR_DELIVERY', actor.user.id, `Trip ${d.reference} started`);
  if (d.groupId) await tx.update(deliveryGroups).set({ status: 'IN_PROGRESS', updatedAt: new Date() }).where(eq(deliveryGroups.id, d.groupId));
  await recordDeliveryHistory(tx, d.id, d.status, 'IN_PROGRESS', actor.user.id, 'Driver started the trip', null, coords?.lat, coords?.lng);
  await audit(tx, actor, { action: 'delivery.start', entityType: 'delivery', entityId: d.id, summary: `${d.reference} started by ${actor.user.fullName}` });
  const ords = await tx.select({ id: orders.id, customerId: orders.customerId, orderNumber: orders.orderNumber }).from(orders).where(inArray(orders.id, stops.map((s) => s.orderId)));
  for (const o of ords) await notifyOrderCustomer(tx, o, 'DELIVERY_STARTED', { driverName: actor.user.fullName });
}

export async function arriveAtStop(tx: Executor, actor: AuthContext, deliveryId: number, stopId: number) {
  const d = await ownDelivery(tx, actor, deliveryId);
  if (d.status !== 'IN_PROGRESS') throw unprocessable('Start the trip before updating stops.', 'DELIVERY_STATE');
  const [s] = await tx.select().from(deliveryStops).where(and(eq(deliveryStops.id, stopId), eq(deliveryStops.deliveryId, d.id))).for('update');
  if (!s) throw notFound('Stop');
  if (s.status === 'ARRIVED') return;
  if (s.status !== 'PENDING') throw unprocessable('This stop is already completed.', 'STOP_STATE');
  await tx.update(deliveryStops).set({ status: 'ARRIVED', arrivedAt: new Date() }).where(eq(deliveryStops.id, s.id));
  await recordDeliveryHistory(tx, d.id, 'PENDING', 'ARRIVED', actor.user.id, null, s.id);
}

export interface CompleteStopInput {
  outcome: 'DELIVERED' | 'FAILED';
  recipientName?: string | null;
  customerConfirmed?: boolean;
  signatureDataUrl?: string | null;
  photoDataUrl?: string | null;
  notes?: string | null;
  cashCollected?: string | null;
  failureReason?: FailureReason | null;
  latitude?: number | null;
  longitude?: number | null;
  deviceRecordedAt?: string | null;
  clientMutationId?: string | null;
}

/**
 * Records the outcome of a stop (proof of delivery). Idempotent by
 * clientMutationId so offline replays are safe.
 *  - DELIVERED: requires recipient name and customer confirmation; the order
 *    becomes Delivered and reserved stock is deducted exactly once.
 *  - FAILED: requires a reason; the order becomes Failed Delivery and keeps its
 *    stock reservation so it can be rescheduled.
 */
export async function completeStop(tx: Executor, actor: AuthContext, deliveryId: number, stopId: number, input: CompleteStopInput) {
  if (input.clientMutationId) {
    const [dup] = await tx.select({ id: deliveryStops.id }).from(deliveryStops).where(eq(deliveryStops.clientMutationId, input.clientMutationId));
    if (dup) return { duplicate: true };
  }
  const d = await ownDelivery(tx, actor, deliveryId);
  if (d.status !== 'IN_PROGRESS') throw unprocessable('Start the trip before recording deliveries.', 'DELIVERY_STATE');
  const [s] = await tx.select().from(deliveryStops).where(and(eq(deliveryStops.id, stopId), eq(deliveryStops.deliveryId, d.id))).for('update');
  if (!s) throw notFound('Stop');
  if (!['PENDING', 'ARRIVED'].includes(s.status) || !s.active) throw unprocessable('This stop has already been completed.', 'STOP_STATE');
  const [order] = await tx.select().from(orders).where(eq(orders.id, s.orderId));
  const [cust] = await tx.select({ name: customers.displayName }).from(customers).where(eq(customers.id, order.customerId));

  const now = new Date();
  const common = {
    active: false,
    completedAt: now,
    arrivedAt: s.arrivedAt ?? now,
    notes: input.notes ?? null,
    recordedById: actor.user.id,
    podLatitude: input.latitude != null ? input.latitude.toFixed(6) : null,
    podLongitude: input.longitude != null ? input.longitude.toFixed(6) : null,
    deviceRecordedAt: input.deviceRecordedAt ? new Date(input.deviceRecordedAt) : null,
    clientMutationId: input.clientMutationId ?? null,
  };

  if (input.outcome === 'DELIVERED') {
    if (!input.recipientName?.trim()) throw badRequest('Enter the name of the person who received the delivery.');
    if (input.customerConfirmed !== true) throw badRequest('The customer must confirm receipt before the stop can be marked delivered.');
    const signaturePath = input.signatureDataUrl ? await saveDataUrlImage(input.signatureDataUrl, 'pod') : null;
    const photoPath = input.photoDataUrl ? await saveDataUrlImage(input.photoDataUrl, 'pod') : null;
    const cash = input.cashCollected && Number(input.cashCollected) > 0 ? Number(input.cashCollected).toFixed(2) : null;
    await tx
      .update(deliveryStops)
      .set({ ...common, status: 'DELIVERED', recipientName: input.recipientName.trim(), customerConfirmed: true, signaturePath, photoPath, cashCollected: cash })
      .where(eq(deliveryStops.id, s.id));
    await setOrderStatusSystem(tx, order.id, 'DELIVERED', actor.user.id, `Delivered on ${d.reference} to ${input.recipientName.trim()}`, { deliveredAt: now });
    await consumeForOrder(tx, order.id, actor.user.id, d.reference);
    if (cash) {
      await recordDriverCollection(tx, actor, {
        orderId: order.id,
        amount: cash,
        notes: `Cash collected on delivery (${d.reference})`,
        idempotencyKey: input.clientMutationId ? `pod-${input.clientMutationId}` : null,
      });
    }
    await recordDeliveryHistory(tx, d.id, s.status, 'DELIVERED', actor.user.id, `Received by ${input.recipientName.trim()}`, s.id, input.latitude, input.longitude);
    await audit(tx, actor, {
      action: 'delivery.stop_delivered',
      entityType: 'order',
      entityId: order.id,
      summary: `${order.orderNumber} delivered on ${d.reference} to ${input.recipientName.trim()}${cash ? `, cash collected ${formatMoney(cash)}` : ''}`,
    });
    await notifyOrderCustomer(tx, order, 'DELIVERY_COMPLETED');
  } else {
    if (!input.failureReason) throw badRequest('Select why the delivery failed.');
    if (input.failureReason === 'OTHER' && !input.notes?.trim()) throw badRequest('Describe what happened.');
    const photoPath = input.photoDataUrl ? await saveDataUrlImage(input.photoDataUrl, 'pod') : null;
    await tx.update(deliveryStops).set({ ...common, status: 'FAILED', failureReason: input.failureReason, photoPath, customerConfirmed: false }).where(eq(deliveryStops.id, s.id));
    const label = FAILURE_REASON_LABELS[input.failureReason];
    await setOrderStatusSystem(tx, order.id, 'FAILED_DELIVERY', actor.user.id, `${label}${input.notes ? ` — ${input.notes}` : ''}`);
    if (d.groupId) {
      await tx
        .update(deliveryGroupOrders)
        .set({ active: false, removedAt: now, removedById: actor.user.id, removalReason: `Delivery failed: ${label}` })
        .where(and(eq(deliveryGroupOrders.groupId, d.groupId), eq(deliveryGroupOrders.orderId, order.id), eq(deliveryGroupOrders.active, true)));
    }
    await recordDeliveryHistory(tx, d.id, s.status, 'FAILED', actor.user.id, label, s.id, input.latitude, input.longitude);
    await audit(tx, actor, { action: 'delivery.stop_failed', entityType: 'order', entityId: order.id, summary: `${order.orderNumber} delivery failed on ${d.reference}: ${label}` });
    await notifyOrderCustomer(tx, order, 'DELIVERY_FAILED', { reason: label });
    await notifyStaff(tx, 'dispatch.view', 'STAFF_DELIVERY_FAILED', { orderNumber: order.orderNumber, customerName: cust?.name, deliveryReference: d.reference, reason: label }, `/admin/orders/${order.id}`);
  }
  await finalizeIfDone(tx, d.id, actor.user.id);
  return { duplicate: false };
}

/** Closes the trip once every stop has an outcome. */
export async function finalizeIfDone(tx: Executor, deliveryId: number, actorId: number) {
  const [d] = await tx.select().from(deliveries).where(eq(deliveries.id, deliveryId));
  if (!d || d.status !== 'IN_PROGRESS') return;
  const stops = await tx.select({ status: deliveryStops.status, orderId: deliveryStops.orderId }).from(deliveryStops).where(eq(deliveryStops.deliveryId, deliveryId));
  const relevant = stops.filter((s) => s.status !== 'REMOVED');
  if (relevant.some((s) => s.status === 'PENDING' || s.status === 'ARRIVED')) return;
  const allDelivered = relevant.every((s) => s.status === 'DELIVERED');
  const status = allDelivered ? 'COMPLETED' : 'PARTIALLY_COMPLETED';
  await tx.update(deliveries).set({ status, completedAt: new Date(), updatedAt: new Date() }).where(eq(deliveries.id, deliveryId));
  if (d.groupId) {
    await tx.update(deliveryGroups).set({ status: 'COMPLETED', updatedAt: new Date() }).where(eq(deliveryGroups.id, d.groupId));
    await tx
      .update(deliveryGroupOrders)
      .set({ active: false, removedAt: new Date(), removalReason: 'Delivery completed' })
      .where(and(eq(deliveryGroupOrders.groupId, d.groupId), eq(deliveryGroupOrders.active, true)));
  }
  await recordDeliveryHistory(tx, deliveryId, 'IN_PROGRESS', status, actorId, allDelivered ? 'All stops delivered' : 'Trip finished with failed stops');
}

export async function reportIssue(
  tx: Executor,
  actor: AuthContext,
  deliveryId: number,
  input: { category: string; description: string; clientMutationId?: string | null },
) {
  if (input.clientMutationId) {
    const [dup] = await tx.select({ id: deliveryIssues.id }).from(deliveryIssues).where(eq(deliveryIssues.clientMutationId, input.clientMutationId));
    if (dup) return dup;
  }
  const d = await ownDelivery(tx, actor, deliveryId);
  const [issue] = await tx
    .insert(deliveryIssues)
    .values({ deliveryId: d.id, reportedById: actor.user.id, category: input.category, description: input.description, clientMutationId: input.clientMutationId ?? null })
    .returning();
  await recordDeliveryHistory(tx, d.id, d.status, d.status, actor.user.id, `Issue reported (${input.category}): ${input.description}`);
  await audit(tx, actor, { action: 'delivery.issue', entityType: 'delivery', entityId: d.id, summary: `${d.reference}: ${input.category} issue — ${input.description}` });
  await notifyStaff(tx, 'dispatch.view', 'STAFF_DELIVERY_ISSUE', { deliveryReference: d.reference, driverName: actor.user.fullName, category: input.category.toLowerCase(), description: input.description }, `/admin/deliveries/${d.id}`);
  return issue;
}

/** Stores a real device location shared by the driver while on an active trip. */
export async function recordLocation(
  tx: Executor,
  actor: AuthContext,
  input: { latitude: number; longitude: number; accuracyM?: number | null; recordedAt?: string | null },
) {
  if (!actor.driverId) throw forbidden();
  const [active] = await tx
    .select({ id: deliveries.id })
    .from(deliveries)
    .where(and(eq(deliveries.driverId, actor.driverId), eq(deliveries.status, 'IN_PROGRESS')));
  if (!active) throw unprocessable('Location sharing is only used while a trip is in progress.', 'NO_ACTIVE_TRIP');
  await tx.insert(driverLocations).values({
    driverId: actor.driverId,
    deliveryId: active.id,
    latitude: input.latitude,
    longitude: input.longitude,
    accuracyM: input.accuracyM ?? null,
    recordedAt: input.recordedAt ? new Date(input.recordedAt) : new Date(),
  });
}

export async function resolveIssue(tx: Executor, actor: AuthContext, issueId: number, resolution: string) {
  const [i] = await tx.select().from(deliveryIssues).where(eq(deliveryIssues.id, issueId));
  if (!i) throw notFound('Issue');
  await tx.update(deliveryIssues).set({ resolvedAt: new Date(), resolvedById: actor.user.id, resolution }).where(eq(deliveryIssues.id, issueId));
  await audit(tx, actor, { action: 'delivery.issue_resolved', entityType: 'delivery', entityId: i.deliveryId, summary: `Issue #${i.id} resolved: ${resolution}` });
}

