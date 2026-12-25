import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { checkLoad, findWay, formatWeight, sumWeightsKg, type DeliveryWayCode } from '@jgo/shared';
import type { Executor } from '../db/client';
import { customers, handovers, orderItems, orders, users } from '../db/schema';
import { badRequest, notFound, unprocessable } from '../lib/errors';
import type { AuthContext } from '../http/auth';
import { audit } from './audit';
import { consumeForOrder } from './inventory';
import { notifyStaff } from './notifications';
import { notifyOrderCustomer, recordOrderHistory } from './orders';
import { nextReference } from './references';
import { getSettings } from './settings';

/*
 * Trips. Sales decides which accepted orders leave together (a PLANNED
 * trip of one delivery way). Once every order in it is paid, the storekeeper
 * records the driver and hands it over: the orders go "on the way".
 *
 * Orders join a trip through orders.handover_id. An order can be in a trip
 * while Finance is still confirming its payment.
 */

/** Orders Sales can put in a trip: accepted, not on the road, not in a trip yet. */
const PLANNABLE = ['AWAITING_PAYMENT', 'READY_AT_STORE'] as const;

export interface DriverInput {
  driverName: string;
  driverPhone: string;
  vehiclePlate?: string | null;
  notes?: string | null;
}

const orderColumns = {
  id: orders.id,
  orderNumber: orders.orderNumber,
  status: orders.status,
  paymentStatus: orders.paymentStatus,
  handoverId: orders.handoverId,
  deliveryWay: orders.deliveryWay,
  deliveryArea: orders.deliveryArea,
  totalWeightKg: orders.totalWeightKg,
  totalQuantity: orders.totalQuantity,
  total: orders.total,
  amountPaid: orders.amountPaid,
  deliveryAddressLine: orders.deliveryAddressLine,
  deliveryDistrict: orders.deliveryDistrict,
  deliverySector: orders.deliverySector,
  deliveryContactPhone: orders.deliveryContactPhone,
  preferredDate: orders.preferredDate,
  preferredWindowStart: orders.preferredWindowStart,
  preferredWindowEnd: orders.preferredWindowEnd,
  updatedAt: orders.updatedAt,
  customerName: customers.displayName,
};

async function withItems<T extends { id: number }>(tx: Executor, rows: T[]) {
  const ids = rows.map((r) => r.id);
  const items = ids.length
    ? await tx.select({ orderId: orderItems.orderId, name: orderItems.productName, quantity: orderItems.quantity }).from(orderItems).where(inArray(orderItems.orderId, ids))
    : [];
  return rows.map((r) => ({ ...r, items: items.filter((i) => i.orderId === r.id) }));
}

const isReady = (o: { status: string; paymentStatus: string }) => o.status === 'READY_AT_STORE' && o.paymentStatus === 'PAID';

/** Accepted orders not yet in a trip (Sales' "to plan" list). */
export async function listUnplannedOrders(tx: Executor) {
  const rows = await tx
    .select(orderColumns)
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(and(inArray(orders.status, [...PLANNABLE]), isNull(orders.handoverId)))
    .orderBy(asc(orders.preferredDate), asc(orders.createdAt));
  return withItems(tx, rows);
}

/** Planned trips with their orders and whether the store can hand them over. */
export async function listPlannedTrips(tx: Executor) {
  const trips = await tx
    .select({ h: handovers, plannedBy: users.fullName })
    .from(handovers)
    .leftJoin(users, eq(users.id, handovers.plannedById))
    .where(eq(handovers.status, 'PLANNED'))
    .orderBy(asc(handovers.createdAt));
  const ids = trips.map((t) => t.h.id);
  const rows = ids.length
    ? await withItems(
        tx,
        await tx
          .select(orderColumns)
          .from(orders)
          .innerJoin(customers, eq(customers.id, orders.customerId))
          .where(inArray(orders.handoverId, ids))
          .orderBy(asc(orders.id)),
      )
    : [];
  return trips.map((t) => {
    const os = rows.filter((o) => o.handoverId === t.h.id);
    return { ...t.h, plannedBy: t.plannedBy, orders: os, ready: os.length > 0 && os.every(isReady), waiting: os.filter((o) => !isReady(o)).map((o) => o.orderNumber) };
  });
}

/** Re-totals a planned trip after orders join or leave; deletes it when empty. */
async function recompute(tx: Executor, tripId: number) {
  const [t] = await tx.select().from(handovers).where(eq(handovers.id, tripId));
  if (!t || t.status !== 'PLANNED') return null;
  const os = await tx.select({ w: orders.totalWeightKg }).from(orders).where(eq(orders.handoverId, tripId));
  if (!os.length) {
    await tx.delete(handovers).where(eq(handovers.id, tripId));
    return null;
  }
  const settings = await getSettings(tx);
  const way = findWay(settings.deliveryWays, t.deliveryWay);
  const totalKg = sumWeightsKg(os.map((o) => o.w));
  const load = way ? checkLoad(way, Number(totalKg)) : null;
  await tx
    .update(handovers)
    .set({ orderCount: os.length, totalWeightKg: totalKg, trips: load?.trips ?? 1, specialCase: load?.state === 'BELOW_MIN' })
    .where(eq(handovers.id, tripId));
  return { totalKg, load };
}

async function lockTrip(tx: Executor, tripId: number) {
  const [t] = await tx.select().from(handovers).where(eq(handovers.id, tripId)).for('update');
  if (!t) throw notFound('Trip');
  return t;
}

/** Tells the store when every order of a planned trip is paid. */
export async function notifyIfTripReady(tx: Executor, tripId: number | null) {
  if (!tripId) return;
  const [t] = await tx.select().from(handovers).where(eq(handovers.id, tripId));
  if (!t || t.status !== 'PLANNED') return;
  const os = await tx.select({ status: orders.status, paymentStatus: orders.paymentStatus }).from(orders).where(eq(orders.handoverId, tripId));
  if (!os.length || !os.every(isReady)) return;
  const settings = await getSettings(tx);
  await notifyStaff(
    tx,
    'store.handover',
    'STAFF_READY_FOR_HANDOVER',
    { orderNumber: t.reference, way: findWay(settings.deliveryWays, t.deliveryWay)?.label ?? '—', weight: formatWeight(t.totalWeightKg) },
    '/admin/store',
  );
}

/**
 * Locks the orders Sales wants to add and checks they can go together:
 * accepted, not in another trip, all on the same delivery way.
 */
async function lockPlannable(tx: Executor, orderIds: number[], wayCode?: DeliveryWayCode) {
  const ids = [...new Set(orderIds)];
  if (!ids.length) throw badRequest('Choose at least one order.');
  const locked = await tx.select().from(orders).where(inArray(orders.id, ids)).orderBy(asc(orders.id)).for('update');
  if (locked.length !== ids.length) throw notFound('Order');
  const bad = locked.filter((o) => !(PLANNABLE as readonly string[]).includes(o.status) || o.handoverId);
  if (bad.length)
    throw unprocessable(`${bad.map((o) => o.orderNumber).join(', ')} can't be added: already in a trip, not accepted yet, or already on the road. Refresh the list.`, 'NOT_PLANNABLE');
  const ways = new Set(locked.map((o) => o.deliveryWay));
  if (ways.size !== 1 || !locked[0].deliveryWay || (wayCode && locked[0].deliveryWay !== wayCode))
    throw unprocessable('A trip can only hold orders of one delivery way.', 'MIXED_WAYS');
  return locked;
}

async function checkMinimum(tx: Executor, wayCode: DeliveryWayCode, weights: string[], sendBelowMinimum?: boolean) {
  const settings = await getSettings(tx);
  const way = findWay(settings.deliveryWays, wayCode);
  if (!way) throw unprocessable('This delivery way is no longer set up. Change the orders to another one.', 'UNKNOWN_WAY');
  const load = checkLoad(way, Number(sumWeightsKg(weights)));
  if (load.state === 'BELOW_MIN' && !sendBelowMinimum)
    throw unprocessable(`${load.message} Tick "Send below the minimum" to plan it anyway.`, 'BELOW_MINIMUM', { load });
  return { way, load };
}

/** Sales plans a new trip from accepted orders of one delivery way. */
export async function planTrip(tx: Executor, actor: AuthContext, input: { orderIds: number[]; notes?: string | null; sendBelowMinimum?: boolean }) {
  const locked = await lockPlannable(tx, input.orderIds);
  const { way, load } = await checkMinimum(tx, locked[0].deliveryWay as DeliveryWayCode, locked.map((o) => o.totalWeightKg), input.sendBelowMinimum);
  const reference = await nextReference(tx, 'handover');
  const [t] = await tx
    .insert(handovers)
    .values({
      reference,
      status: 'PLANNED',
      deliveryWay: way.code,
      notes: input.notes?.trim() || null,
      orderCount: locked.length,
      totalWeightKg: sumWeightsKg(locked.map((o) => o.totalWeightKg)),
      trips: load.trips,
      specialCase: load.state === 'BELOW_MIN',
      plannedById: actor.user.id,
    })
    .returning();
  await tx.update(orders).set({ handoverId: t.id, updatedAt: new Date() }).where(inArray(orders.id, locked.map((o) => o.id)));
  await audit(tx, actor, {
    action: 'trip.plan',
    entityType: 'handover',
    entityId: t.id,
    summary: `${reference}: ${locked.length} order(s), ${formatWeight(load.totalKg)} on ${way.label}${load.state === 'BELOW_MIN' ? ' (below the minimum, special case)' : ''}${load.trips > 1 ? ` — ${load.trips} trips` : ''}`,
    changes: { orders: locked.map((o) => o.orderNumber) },
  });
  await notifyIfTripReady(tx, t.id);
  return { trip: t, load };
}

/** Sales adds more orders to a trip that hasn't left. */
export async function addToTrip(tx: Executor, actor: AuthContext, tripId: number, input: { orderIds: number[]; sendBelowMinimum?: boolean }) {
  const t = await lockTrip(tx, tripId);
  if (t.status !== 'PLANNED') throw unprocessable('This trip has already left the store.', 'ALREADY_HANDED_OVER');
  const locked = await lockPlannable(tx, input.orderIds, t.deliveryWay);
  const current = await tx.select({ w: orders.totalWeightKg }).from(orders).where(eq(orders.handoverId, t.id));
  await checkMinimum(tx, t.deliveryWay, [...current.map((c) => c.w), ...locked.map((o) => o.totalWeightKg)], input.sendBelowMinimum ?? t.specialCase);
  await tx.update(orders).set({ handoverId: t.id, updatedAt: new Date() }).where(inArray(orders.id, locked.map((o) => o.id)));
  const r = await recompute(tx, t.id);
  await audit(tx, actor, { action: 'trip.add', entityType: 'handover', entityId: t.id, summary: `${t.reference}: added ${locked.map((o) => o.orderNumber).join(', ')}` });
  await notifyIfTripReady(tx, t.id);
  return r;
}

/** Takes one order out of a planned trip (it goes back to "to plan"). */
export async function removeFromTrip(tx: Executor, actor: AuthContext, orderId: number, reason = 'Removed from trip') {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
  if (!o) throw notFound('Order');
  if (!o.handoverId) return;
  const t = await lockTrip(tx, o.handoverId);
  if (t.status !== 'PLANNED') throw unprocessable('This order has already left with its driver.', 'ALREADY_HANDED_OVER');
  await tx.update(orders).set({ handoverId: null, updatedAt: new Date() }).where(eq(orders.id, o.id));
  await recompute(tx, t.id);
  await audit(tx, actor, { action: 'trip.remove', entityType: 'handover', entityId: t.id, summary: `${t.reference}: ${o.orderNumber} removed — ${reason}` });
  await notifyIfTripReady(tx, t.id);
}

/** Cancels a planned trip; its orders go back to "to plan". */
export async function cancelTrip(tx: Executor, actor: AuthContext, tripId: number) {
  const t = await lockTrip(tx, tripId);
  if (t.status !== 'PLANNED') throw unprocessable('This trip has already left the store.', 'ALREADY_HANDED_OVER');
  const os = await tx.select({ id: orders.id, orderNumber: orders.orderNumber }).from(orders).where(eq(orders.handoverId, t.id));
  await tx.update(orders).set({ handoverId: null, updatedAt: new Date() }).where(eq(orders.handoverId, t.id));
  await tx.delete(handovers).where(eq(handovers.id, t.id));
  await audit(tx, actor, { action: 'trip.cancel', entityType: 'handover', entityId: t.id, summary: `${t.reference} cancelled; ${os.map((o) => o.orderNumber).join(', ') || 'no orders'} back to planning` });
}

/**
 * The storekeeper hands a planned trip to a driver. Every order must be paid.
 * The orders go "on the way", their stock leaves the store and each customer
 * is told who is bringing their gas.
 */
export async function handOverTrip(tx: Executor, actor: AuthContext, tripId: number, input: DriverInput) {
  if (!input.driverName?.trim()) throw badRequest("Enter the driver's name.", { fields: { driverName: "Enter the driver's name" } });
  if (!input.driverPhone?.trim()) throw badRequest("Enter the driver's phone number.", { fields: { driverPhone: "Enter the driver's phone number" } });
  const t = await lockTrip(tx, tripId);
  if (t.status !== 'PLANNED') throw unprocessable('This trip has already been handed over.', 'ALREADY_HANDED_OVER');
  const locked = await tx.select().from(orders).where(eq(orders.handoverId, t.id)).orderBy(asc(orders.id)).for('update');
  if (!locked.length) throw unprocessable('This trip has no orders.', 'EMPTY_TRIP');
  const waiting = locked.filter((o) => !isReady(o));
  if (waiting.length)
    throw unprocessable(`Still waiting for payment: ${waiting.map((o) => o.orderNumber).join(', ')}. Hand over once Finance confirms, or ask Sales to take ${waiting.length === 1 ? 'it' : 'them'} out of the trip.`, 'NOT_READY');

  const settings = await getSettings(tx);
  const way = findWay(settings.deliveryWays, t.deliveryWay);
  const driverName = input.driverName.trim();
  const driverPhone = input.driverPhone.trim();
  const now = new Date();
  await tx
    .update(handovers)
    .set({
      status: 'HANDED_OVER',
      driverName,
      driverPhone,
      vehiclePlate: input.vehiclePlate?.trim() || null,
      notes: [t.notes, input.notes?.trim()].filter(Boolean).join(' · ') || null,
      handedOverById: actor.user.id,
      handedOverAt: now,
    })
    .where(eq(handovers.id, t.id));
  for (const o of locked) {
    await consumeForOrder(tx, o.id, actor.user.id, t.reference);
    await tx.update(orders).set({ status: 'ON_THE_WAY', updatedAt: now }).where(eq(orders.id, o.id));
    await recordOrderHistory(tx, o.id, 'STATUS', o.status, 'ON_THE_WAY', actor.user.id, `Handed to ${driverName} (${driverPhone}) — ${t.reference}`);
    await notifyOrderCustomer(tx, o, 'ORDER_ON_THE_WAY', { driverName, driverPhone, way: way?.label ?? '' });
  }
  await audit(tx, actor, {
    action: 'store.handover',
    entityType: 'handover',
    entityId: t.id,
    summary: `${t.reference}: ${locked.length} order(s), ${formatWeight(t.totalWeightKg)} on ${way?.label ?? t.deliveryWay} handed to ${driverName}`,
    changes: { orders: locked.map((o) => o.orderNumber) },
  });
  return { reference: t.reference };
}

/** Corrects the driver details on a trip already handed over (typing mistakes). */
export async function updateHandoverDriver(tx: Executor, actor: AuthContext, id: number, input: DriverInput) {
  const t = await lockTrip(tx, id);
  if (t.status !== 'HANDED_OVER') throw unprocessable('This trip has not been handed over yet.', 'NOT_HANDED_OVER');
  if (!input.driverName?.trim() || !input.driverPhone?.trim()) throw badRequest("Enter the driver's name and phone number.");
  await tx
    .update(handovers)
    .set({ driverName: input.driverName.trim(), driverPhone: input.driverPhone.trim(), vehiclePlate: input.vehiclePlate?.trim() || null, notes: input.notes?.trim() || null })
    .where(eq(handovers.id, id));
  await audit(tx, actor, {
    action: 'store.handover_edit',
    entityType: 'handover',
    entityId: id,
    summary: `${t.reference}: driver details corrected`,
    changes: { before: { driverName: t.driverName, driverPhone: t.driverPhone, vehiclePlate: t.vehiclePlate }, after: input },
  });
}

/** Trips handed over, newest first, with their orders and current status. */
export async function listHandovers(tx: Executor, opts: { page: number; pageSize: number }) {
  const where = eq(handovers.status, 'HANDED_OVER');
  const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(handovers).where(where);
  const rows = await tx
    .select({ h: handovers, by: users.fullName })
    .from(handovers)
    .leftJoin(users, eq(users.id, handovers.handedOverById))
    .where(where)
    .orderBy(desc(handovers.handedOverAt), desc(handovers.id))
    .limit(opts.pageSize)
    .offset((opts.page - 1) * opts.pageSize);
  const ids = rows.map((r) => r.h.id);
  const ords = ids.length
    ? await tx
        .select({
          id: orders.id,
          handoverId: orders.handoverId,
          orderNumber: orders.orderNumber,
          status: orders.status,
          totalWeightKg: orders.totalWeightKg,
          customerName: customers.displayName,
        })
        .from(orders)
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(inArray(orders.handoverId, ids))
    : [];
  return {
    total: Number(count),
    page: opts.page,
    pageSize: opts.pageSize,
    rows: rows.map((r) => ({ ...r.h, handedOverBy: r.by, orders: ords.filter((o) => o.handoverId === r.h.id) })),
  };
}

/** Recently used drivers, so the storekeeper can pick instead of typing. */
export async function recentDrivers(tx: Executor) {
  return tx
    .select({ driverName: handovers.driverName, driverPhone: handovers.driverPhone, vehiclePlate: sql<string | null>`max(${handovers.vehiclePlate})`, lastUsed: sql<Date>`max(${handovers.handedOverAt})` })
    .from(handovers)
    .where(eq(handovers.status, 'HANDED_OVER'))
    .groupBy(handovers.driverName, handovers.driverPhone)
    .orderBy(sql`max(${handovers.handedOverAt}) desc`)
    .limit(20);
}
