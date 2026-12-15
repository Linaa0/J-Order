import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  DISPATCH_PLANNABLE_STATUSES,
  DISPATCHABLE_STATUSES,
  evaluateTruck,
  formatWeight,
  OPEN_DELIVERY_STATUSES,
  recommendTruck,
  suggestAdditionsToGroups,
  suggestGroups,
  sumMoney,
  sumWeightsKg,
  usableCapacityKg,
  validateGroupComposition,
  centroid,
  optimizeRoute,
  type AllSettings,
  type GroupingOptions,
  type GroupingOrder,
  type TruckCandidate,
} from '@jgo/shared';
import type { Executor } from '../db/client';
import {
  branches,
  customers,
  deliveries,
  deliveryGroupOrders,
  deliveryGroups,
  deliveryStatusHistory,
  deliveryStops,
  drivers,
  notifications,
  orders,
  trucks,
  users,
} from '../db/schema';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors';
import { kigaliToday } from '../lib/time';
import type { AuthContext } from '../http/auth';
import { audit } from './audit';
import { notifyUser } from './notifications';
import { notifyOrderCustomer, recordOrderHistory, setOrderStatusSystem } from './orders';
import { nextReference } from './references';
import { planRoute } from './routing';
import { getSettings } from './settings';

/* ----------------------------------------------------------------- loading */

export interface PlanningOrder extends GroupingOrder {
  orderNumber: string;
  status: string;
  paymentStatus: string;
  customerName: string;
  addressLine: string;
  district: string | null;
  totalQuantity: number;
  total: string;
}

const planningSelect = {
  id: orders.id,
  orderNumber: orders.orderNumber,
  customerId: orders.customerId,
  customerName: customers.displayName,
  status: orders.status,
  paymentStatus: orders.paymentStatus,
  latitude: orders.latitude,
  longitude: orders.longitude,
  weightKg: orders.totalWeightKg,
  totalQuantity: orders.totalQuantity,
  total: orders.total,
  preferredDate: orders.preferredDate,
  windowStart: orders.preferredWindowStart,
  windowEnd: orders.preferredWindowEnd,
  addressLine: orders.deliveryAddressLine,
  district: orders.deliveryDistrict,
};

function toPlanning(r: any): PlanningOrder {
  return {
    id: r.id,
    orderNumber: r.orderNumber,
    customerId: r.customerId,
    customerName: r.customerName,
    status: r.status,
    paymentStatus: r.paymentStatus,
    lat: r.latitude === null ? null : Number(r.latitude),
    lng: r.longitude === null ? null : Number(r.longitude),
    weightKg: r.weightKg,
    totalQuantity: r.totalQuantity,
    total: r.total,
    preferredDate: r.preferredDate,
    windowStart: r.windowStart,
    windowEnd: r.windowEnd,
    addressLine: r.addressLine,
    district: r.district,
  };
}

export async function loadPlanningOrders(tx: Executor, orderIds: number[], lock = false): Promise<PlanningOrder[]> {
  if (!orderIds.length) return [];
  const ids = [...new Set(orderIds)].sort((a, b) => a - b);
  if (lock) {
    // Lock order rows in a consistent order before reading joined data.
    await tx.select({ id: orders.id }).from(orders).where(inArray(orders.id, ids)).orderBy(asc(orders.id)).for('update');
  }
  const rows = await tx
    .select(planningSelect)
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(inArray(orders.id, ids))
    .orderBy(asc(orders.id));
  return rows.map(toPlanning);
}

/** Orders that can be planned, are not in an active group and not on a live trip. */
export async function loadUngroupedPlannableOrders(tx: Executor): Promise<PlanningOrder[]> {
  const rows = await tx
    .select(planningSelect)
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(
      and(
        inArray(orders.status, DISPATCH_PLANNABLE_STATUSES),
        sql`not exists (select 1 from delivery_group_orders g where g.order_id = ${orders.id} and g.active = true)`,
        sql`not exists (select 1 from delivery_stops s where s.order_id = ${orders.id} and s.active = true)`,
      ),
    )
    .orderBy(asc(orders.id));
  return rows.map(toPlanning);
}

export async function loadTruckCandidates(tx: Executor, lockId?: number): Promise<(TruckCandidate & { branchId: number | null; defaultDriverId: number | null })[]> {
  if (lockId) await tx.select({ id: trucks.id }).from(trucks).where(eq(trucks.id, lockId)).for('update');
  const rows = await tx
    .select({
      id: trucks.id,
      code: trucks.code,
      registrationNumber: trucks.registrationNumber,
      capacityKg: trucks.capacityKg,
      operationalStatus: trucks.operationalStatus,
      maintenanceStatus: trucks.maintenanceStatus,
      branchId: trucks.branchId,
      defaultDriverId: trucks.defaultDriverId,
      // Qualified explicitly: in single-table selects Drizzle renders columns unqualified, which would bind to d.id here.
      openDeliveries: sql<number>`(select count(*)::int from deliveries d where d.truck_id = "trucks"."id" and d.status in ('AWAITING_DRIVER','SCHEDULED','IN_PROGRESS'))`,
    })
    .from(trucks)
    .where(lockId ? eq(trucks.id, lockId) : sql`true`)
    .orderBy(asc(trucks.capacityKg), asc(trucks.code));
  return rows.map((r) => ({ ...r, hasOpenDelivery: Number(r.openDeliveries) > 0 }));
}

/** Largest usable load of an available truck (falls back to configured classes if none is free). */
export function groupingOptions(settings: AllSettings, fleet: TruckCandidate[]): GroupingOptions {
  const pct = settings.dispatch.loadingLimitPercent;
  const available = fleet.filter((t) => t.operationalStatus === 'ACTIVE' && t.maintenanceStatus !== 'IN_MAINTENANCE');
  const source = available.length ? available.map((t) => t.capacityKg) : settings.truckCapacities.map((c) => c.capacityKg);
  return {
    proximityKm: settings.dispatch.proximityKm,
    maxStopsPerGroup: settings.dispatch.maxStopsPerGroup,
    requireSameDate: settings.dispatch.requireSameDate,
    requireTimeWindowOverlap: settings.dispatch.requireTimeWindowOverlap,
    maxLoadKg: Math.max(0, ...source.map((c) => usableCapacityKg(c, pct))),
  };
}

export async function getDefaultDepot(tx: Executor, branchId?: number | null) {
  if (branchId) {
    const [b] = await tx.select().from(branches).where(eq(branches.id, branchId));
    if (b) return b;
  }
  const [d] = await tx.select().from(branches).where(and(eq(branches.isDefault, true), eq(branches.active, true)));
  if (!d) throw unprocessable('No default depot is configured. Add a branch in Settings → Branches.', 'NO_DEPOT');
  return d;
}

/* ------------------------------------------------------------- suggestions */

export async function getSuggestions(tx: Executor) {
  const settings = await getSettings(tx);
  const fleet = await loadTruckCandidates(tx);
  const opts = groupingOptions(settings, fleet);
  const candidates = await loadUngroupedPlannableOrders(tx);
  const result = suggestGroups(candidates, opts);
  const byId = new Map(candidates.map((o) => [o.id, o]));
  const depot = await getDefaultDepot(tx).catch(() => null);
  const pct = settings.dispatch.loadingLimitPercent;

  const groups = result.groups.map((g) => {
    const members = g.orderIds.map((id) => byId.get(id)!);
    const rec = recommendTruck(fleet, g.totalWeightKg, pct);
    const route = depot
      ? optimizeRoute(
          { lat: Number(depot.latitude), lng: Number(depot.longitude) },
          members.map((m) => ({ id: m.id, lat: m.lat!, lng: m.lng!, windowStart: m.windowStart, windowEnd: m.windowEnd })),
          {
            averageSpeedKmh: settings.dispatch.averageSpeedKmh,
            serviceMinutesPerStop: settings.dispatch.serviceMinutesPerStop,
            departureTime: settings.dispatch.defaultDepartureTime,
          },
        )
      : null;
    return {
      ...g,
      totalQuantity: members.reduce((s, m) => s + m.totalQuantity, 0),
      totalValue: sumMoney(members.map((m) => m.total)),
      orders: members,
      allReady: members.every((m) => DISPATCHABLE_STATUSES.includes(m.status as never)),
      recommendedTruck: rec
        ? { id: rec.truck.id, code: rec.truck.code, registrationNumber: rec.truck.registrationNumber, capacityKg: rec.truck.capacityKg, utilizationPercent: rec.utilizationPercent, remainingKg: rec.remainingKg }
        : null,
      route: route ? { sequence: route.stops.map((s) => s.id), stops: route.stops, totalDistanceKm: route.totalDistanceKm, source: 'STRAIGHT_LINE' as const } : null,
    };
  });

  const singles = result.singles.map((s) => ({ ...s, order: byId.get(s.orderId)! }));
  // Suggest joining existing confirmed (not yet trucked) groups
  const confirmed = await loadGroupsWithOrders(tx, ['CONFIRMED']);
  const additions = suggestAdditionsToGroups(
    singles.filter((s) => s.reason !== 'NO_COORDINATES').map((s) => s.order),
    confirmed.map((g) => ({ id: g.id, reference: g.reference, orders: g.orders })),
    opts,
  ).map((a) => ({ ...a, orderNumber: byId.get(a.orderId)?.orderNumber }));

  return { options: opts, groups, singles, additions };
}

export async function loadGroupsWithOrders(tx: Executor, statuses: string[]) {
  const groups = await tx
    .select()
    .from(deliveryGroups)
    .where(inArray(deliveryGroups.status, statuses as never))
    .orderBy(desc(deliveryGroups.createdAt));
  if (!groups.length) return [];
  const links = await tx
    .select({ groupId: deliveryGroupOrders.groupId, orderId: deliveryGroupOrders.orderId, active: deliveryGroupOrders.active })
    .from(deliveryGroupOrders)
    .where(inArray(deliveryGroupOrders.groupId, groups.map((g) => g.id)));
  const activeStatuses = new Set(['CONFIRMED', 'PLANNED', 'IN_PROGRESS']);
  const relevant = links.filter((l) => {
    const g = groups.find((x) => x.id === l.groupId)!;
    return activeStatuses.has(g.status) ? l.active : true;
  });
  const ords = await loadPlanningOrders(tx, relevant.map((l) => l.orderId));
  const byId = new Map(ords.map((o) => [o.id, o]));
  return groups.map((g) => ({
    ...g,
    orders: relevant.filter((l) => l.groupId === g.id).map((l) => byId.get(l.orderId)!).filter(Boolean),
  }));
}

/* ---------------------------------------------------------- group editing */

function compositionOrThrow(ordersInGroup: PlanningOrder[], opts: GroupingOptions, acknowledgeWarnings: boolean) {
  const check = validateGroupComposition(ordersInGroup, opts);
  if (check.errors.length) {
    throw unprocessable(check.errors.map((e) => e.message).join(' '), 'INVALID_GROUP', { errors: check.errors, warnings: check.warnings });
  }
  if (check.warnings.length && !acknowledgeWarnings) {
    throw conflict('Please review the warnings for this group.', 'GROUP_WARNINGS', { warnings: check.warnings });
  }
  return check;
}

function assertEligibleForGrouping(o: PlanningOrder) {
  if (!DISPATCH_PLANNABLE_STATUSES.includes(o.status as never)) {
    throw unprocessable(
      `Order ${o.orderNumber} is ${o.status.replace(/_/g, ' ').toLowerCase()} and cannot be grouped. Only approved orders awaiting dispatch can be grouped.`,
      'INELIGIBLE_ORDER',
    );
  }
}

async function assertNotGroupedOrOnTrip(tx: Executor, orderIds: number[], exceptGroupId?: number) {
  const linked = await tx
    .select({ orderId: deliveryGroupOrders.orderId, ref: deliveryGroups.reference, groupId: deliveryGroups.id })
    .from(deliveryGroupOrders)
    .innerJoin(deliveryGroups, eq(deliveryGroups.id, deliveryGroupOrders.groupId))
    .where(and(inArray(deliveryGroupOrders.orderId, orderIds), eq(deliveryGroupOrders.active, true)));
  const clash = linked.filter((l) => l.groupId !== exceptGroupId);
  if (clash.length) {
    throw conflict(`Order(s) already belong to an active delivery group: ${clash.map((c) => c.ref).join(', ')}.`, 'ALREADY_GROUPED');
  }
  const onTrip = await tx
    .select({ orderId: deliveryStops.orderId })
    .from(deliveryStops)
    .where(and(inArray(deliveryStops.orderId, orderIds), eq(deliveryStops.active, true)));
  if (onTrip.length) throw conflict('One or more orders are already on a delivery trip.', 'ON_TRIP');
}

async function setClassification(tx: Executor, orderIds: number[], value: 'SINGLE' | 'GROUPED', actorId: number, reason: string) {
  if (!orderIds.length) return;
  const current = await tx.select({ id: orders.id, c: orders.classification }).from(orders).where(inArray(orders.id, orderIds));
  for (const o of current) {
    if (o.c === value) continue;
    await tx.update(orders).set({ classification: value, updatedAt: new Date() }).where(eq(orders.id, o.id));
    await recordOrderHistory(tx, o.id, 'CLASSIFICATION', o.c, value, actorId, reason);
  }
}

async function lockGroup(tx: Executor, groupId: number) {
  const [g] = await tx.select().from(deliveryGroups).where(eq(deliveryGroups.id, groupId)).for('update');
  if (!g) throw notFound('Delivery group');
  return g;
}

async function activeGroupOrderIds(tx: Executor, groupId: number) {
  const rows = await tx
    .select({ orderId: deliveryGroupOrders.orderId })
    .from(deliveryGroupOrders)
    .where(and(eq(deliveryGroupOrders.groupId, groupId), eq(deliveryGroupOrders.active, true)));
  return rows.map((r) => r.orderId);
}

function assertEditable(g: typeof deliveryGroups.$inferSelect) {
  if (g.status !== 'CONFIRMED') {
    throw unprocessable(
      g.status === 'PLANNED'
        ? `${g.reference} already has a truck assigned. Cancel its delivery plan before changing the group.`
        : `${g.reference} is ${g.status.toLowerCase().replace('_', ' ')} and can no longer be changed.`,
      'GROUP_LOCKED',
    );
  }
}

export async function createGroup(
  tx: Executor,
  actor: AuthContext,
  input: { orderIds: number[]; notes?: string | null; source?: 'SUGGESTED' | 'MANUAL'; acknowledgeWarnings?: boolean },
) {
  const ids = [...new Set(input.orderIds)];
  if (ids.length < 2) throw badRequest('Select at least two orders to create a group.');
  const settings = await getSettings(tx);
  const opts = groupingOptions(settings, await loadTruckCandidates(tx));
  const members = await loadPlanningOrders(tx, ids, true);
  if (members.length !== ids.length) throw notFound('One or more orders');
  members.forEach(assertEligibleForGrouping);
  await assertNotGroupedOrOnTrip(tx, ids);
  const check = compositionOrThrow(members, opts, !!input.acknowledgeWarnings);

  const reference = await nextReference(tx, 'group');
  const c = centroid(members.map((m) => ({ lat: m.lat!, lng: m.lng! })));
  const [group] = await tx
    .insert(deliveryGroups)
    .values({
      reference,
      status: 'CONFIRMED',
      source: input.source ?? 'MANUAL',
      plannedDate: check.preferredDate ?? kigaliToday(),
      centroidLat: c.lat.toFixed(6),
      centroidLng: c.lng.toFixed(6),
      notes: input.notes ?? null,
      createdById: actor.user.id,
    })
    .returning();
  await tx.insert(deliveryGroupOrders).values(ids.map((orderId) => ({ groupId: group.id, orderId, addedById: actor.user.id })));
  await setClassification(tx, ids, 'GROUPED', actor.user.id, `Grouped into ${reference}`);
  await audit(tx, actor, {
    action: 'group.create',
    entityType: 'delivery_group',
    entityId: group.id,
    summary: `${reference} created (${input.source === 'SUGGESTED' ? 'from suggestion' : 'manually'}) with ${members.length} orders: ${members.map((m) => m.orderNumber).join(', ')} — ${formatWeight(check.totalWeightKg)}`,
    changes: { orderIds: ids, warnings: check.warnings.map((w) => w.message) },
  });
  return group;
}

export async function addOrdersToGroup(tx: Executor, actor: AuthContext, groupId: number, orderIds: number[], acknowledgeWarnings = false) {
  const g = await lockGroup(tx, groupId);
  assertEditable(g);
  const existing = await activeGroupOrderIds(tx, groupId);
  const newIds = [...new Set(orderIds)].filter((id) => !existing.includes(id));
  if (!newIds.length) throw badRequest('Select orders that are not already in this group.');
  const settings = await getSettings(tx);
  const opts = groupingOptions(settings, await loadTruckCandidates(tx));
  const added = await loadPlanningOrders(tx, newIds, true);
  if (added.length !== newIds.length) throw notFound('One or more orders');
  added.forEach(assertEligibleForGrouping);
  await assertNotGroupedOrOnTrip(tx, newIds, groupId);
  const all = await loadPlanningOrders(tx, [...existing, ...newIds]);
  const check = compositionOrThrow(all, opts, acknowledgeWarnings);
  await tx.insert(deliveryGroupOrders).values(newIds.map((orderId) => ({ groupId, orderId, addedById: actor.user.id })));
  await setClassification(tx, newIds, 'GROUPED', actor.user.id, `Added to ${g.reference}`);
  await refreshGroupCentroid(tx, groupId, all, check.preferredDate);
  await audit(tx, actor, {
    action: 'group.add_orders',
    entityType: 'delivery_group',
    entityId: groupId,
    summary: `Added ${added.map((a) => a.orderNumber).join(', ')} to ${g.reference} — new weight ${formatWeight(check.totalWeightKg)}`,
  });
}

async function refreshGroupCentroid(tx: Executor, groupId: number, members: PlanningOrder[], plannedDate?: string | null) {
  const located = members.filter((m) => m.lat !== null);
  if (!located.length) return;
  const c = centroid(located.map((m) => ({ lat: m.lat!, lng: m.lng! })));
  await tx
    .update(deliveryGroups)
    .set({ centroidLat: c.lat.toFixed(6), centroidLng: c.lng.toFixed(6), updatedAt: new Date(), ...(plannedDate ? { plannedDate } : {}) })
    .where(eq(deliveryGroups.id, groupId));
}

async function deactivateLinks(tx: Executor, groupId: number, orderIds: number[], actorId: number, reason: string) {
  if (!orderIds.length) return;
  await tx
    .update(deliveryGroupOrders)
    .set({ active: false, removedAt: new Date(), removedById: actorId, removalReason: reason })
    .where(and(eq(deliveryGroupOrders.groupId, groupId), inArray(deliveryGroupOrders.orderId, orderIds), eq(deliveryGroupOrders.active, true)));
}

/**
 * Removes an order from a confirmed group. If fewer than two orders remain the
 * group is dissolved and the remaining order becomes a single order again.
 */
export async function removeOrderFromGroup(tx: Executor, actor: AuthContext, groupId: number, orderId: number, reason: string) {
  const g = await lockGroup(tx, groupId);
  assertEditable(g);
  const ids = await activeGroupOrderIds(tx, groupId);
  if (!ids.includes(orderId)) throw notFound('Order in this group');
  await deactivateLinks(tx, groupId, [orderId], actor.user.id, reason);
  await setClassification(tx, [orderId], 'SINGLE', actor.user.id, `Removed from ${g.reference}`);
  const remaining = ids.filter((id) => id !== orderId);
  let dissolved = false;
  if (remaining.length < 2) {
    await deactivateLinks(tx, groupId, remaining, actor.user.id, 'Group dissolved (fewer than two orders)');
    await setClassification(tx, remaining, 'SINGLE', actor.user.id, `${g.reference} dissolved`);
    await tx.update(deliveryGroups).set({ status: 'CANCELLED', cancelledReason: 'Fewer than two orders remained', updatedAt: new Date() }).where(eq(deliveryGroups.id, groupId));
    dissolved = true;
  } else {
    await refreshGroupCentroid(tx, groupId, await loadPlanningOrders(tx, remaining));
  }
  const [o] = await tx.select({ n: orders.orderNumber }).from(orders).where(eq(orders.id, orderId));
  await audit(tx, actor, {
    action: 'group.remove_order',
    entityType: 'delivery_group',
    entityId: groupId,
    summary: `Removed ${o?.n} from ${g.reference}: ${reason}${dissolved ? ' — group dissolved' : ''}`,
  });
  return { dissolved };
}

export async function removeOrderFromGroupHook(tx: Executor, orderId: number, actor: AuthContext, reason: string) {
  const [link] = await tx
    .select({ groupId: deliveryGroupOrders.groupId })
    .from(deliveryGroupOrders)
    .where(and(eq(deliveryGroupOrders.orderId, orderId), eq(deliveryGroupOrders.active, true)));
  if (link) await removeOrderFromGroup(tx, actor, link.groupId, orderId, reason);
}

export async function splitGroup(tx: Executor, actor: AuthContext, groupId: number, moveOrderIds: number[], acknowledgeWarnings = false) {
  const g = await lockGroup(tx, groupId);
  assertEditable(g);
  const ids = await activeGroupOrderIds(tx, groupId);
  const move = [...new Set(moveOrderIds)];
  if (move.some((id) => !ids.includes(id))) throw badRequest('Only orders in this group can be split off.');
  const stay = ids.filter((id) => !move.includes(id));
  if (move.length < 2 || stay.length < 2)
    throw unprocessable('Each resulting group must keep at least two orders. Remove orders individually instead.', 'SPLIT_TOO_SMALL');
  const settings = await getSettings(tx);
  const opts = groupingOptions(settings, await loadTruckCandidates(tx));
  const moveOrders = await loadPlanningOrders(tx, move, true);
  const stayOrders = await loadPlanningOrders(tx, stay);
  compositionOrThrow(moveOrders, opts, acknowledgeWarnings);
  compositionOrThrow(stayOrders, opts, acknowledgeWarnings);

  await deactivateLinks(tx, groupId, move, actor.user.id, 'Split into a new group');
  const reference = await nextReference(tx, 'group');
  const c = centroid(moveOrders.map((m) => ({ lat: m.lat!, lng: m.lng! })));
  const [ng] = await tx
    .insert(deliveryGroups)
    .values({ reference, status: 'CONFIRMED', source: 'SPLIT', plannedDate: g.plannedDate, centroidLat: c.lat.toFixed(6), centroidLng: c.lng.toFixed(6), createdById: actor.user.id, notes: `Split from ${g.reference}` })
    .returning();
  await tx.insert(deliveryGroupOrders).values(move.map((orderId) => ({ groupId: ng.id, orderId, addedById: actor.user.id })));
  await refreshGroupCentroid(tx, groupId, stayOrders);
  await audit(tx, actor, {
    action: 'group.split',
    entityType: 'delivery_group',
    entityId: groupId,
    summary: `Split ${g.reference}: ${moveOrders.map((m) => m.orderNumber).join(', ')} moved to ${reference}`,
    changes: { newGroupId: ng.id, moved: move, remaining: stay },
  });
  return ng;
}

export async function mergeGroups(tx: Executor, actor: AuthContext, groupIds: number[], acknowledgeWarnings = false) {
  const ids = [...new Set(groupIds)].sort((a, b) => a - b);
  if (ids.length < 2) throw badRequest('Select at least two groups to merge.');
  const groups = [];
  for (const id of ids) {
    const g = await lockGroup(tx, id);
    assertEditable(g);
    groups.push(g);
  }
  const target = groups[0];
  const orderIdsByGroup = new Map<number, number[]>();
  for (const g of groups) orderIdsByGroup.set(g.id, await activeGroupOrderIds(tx, g.id));
  const allIds = [...orderIdsByGroup.values()].flat();
  const settings = await getSettings(tx);
  const opts = groupingOptions(settings, await loadTruckCandidates(tx));
  const all = await loadPlanningOrders(tx, allIds, true);
  const check = compositionOrThrow(all, opts, acknowledgeWarnings);

  for (const g of groups.slice(1)) {
    const moved = orderIdsByGroup.get(g.id)!;
    await deactivateLinks(tx, g.id, moved, actor.user.id, `Merged into ${target.reference}`);
    await tx.insert(deliveryGroupOrders).values(moved.map((orderId) => ({ groupId: target.id, orderId, addedById: actor.user.id })));
    await tx.update(deliveryGroups).set({ status: 'CANCELLED', cancelledReason: `Merged into ${target.reference}`, updatedAt: new Date() }).where(eq(deliveryGroups.id, g.id));
  }
  await refreshGroupCentroid(tx, target.id, all, check.preferredDate);
  await audit(tx, actor, {
    action: 'group.merge',
    entityType: 'delivery_group',
    entityId: target.id,
    summary: `Merged ${groups.slice(1).map((g) => g.reference).join(', ')} into ${target.reference} — ${all.length} orders, ${formatWeight(check.totalWeightKg)}`,
  });
  return target;
}

export async function dissolveGroup(tx: Executor, actor: AuthContext, groupId: number, reason: string) {
  const g = await lockGroup(tx, groupId);
  assertEditable(g);
  const ids = await activeGroupOrderIds(tx, groupId);
  await deactivateLinks(tx, groupId, ids, actor.user.id, `Group dissolved: ${reason}`);
  await setClassification(tx, ids, 'SINGLE', actor.user.id, `${g.reference} dissolved`);
  await tx.update(deliveryGroups).set({ status: 'CANCELLED', cancelledReason: reason, updatedAt: new Date() }).where(eq(deliveryGroups.id, groupId));
  await audit(tx, actor, { action: 'group.dissolve', entityType: 'delivery_group', entityId: groupId, summary: `Dissolved ${g.reference}: ${reason}` });
}

/* ---------------------------------------------------------- truck & driver */

export async function evaluateDriver(tx: Executor, driverId: number, plannedDate: string, exceptDeliveryId?: number) {
  const [d] = await tx
    .select({ driver: drivers, user: users })
    .from(drivers)
    .innerJoin(users, eq(users.id, drivers.userId))
    .where(eq(drivers.id, driverId))
    .for('update', { of: drivers });
  if (!d) throw notFound('Driver');
  const reasons: string[] = [];
  if (d.user.status !== 'ACTIVE') reasons.push('Driver account is suspended.');
  if (d.driver.status !== 'AVAILABLE') reasons.push(`Driver is ${d.driver.status.toLowerCase().replace('_', ' ')}.`);
  if (d.driver.licenseExpiry && d.driver.licenseExpiry < plannedDate) reasons.push('Driver licence expires before the planned date.');
  const open = await tx
    .select({ id: deliveries.id, ref: deliveries.reference })
    .from(deliveries)
    .where(and(eq(deliveries.driverId, driverId), inArray(deliveries.status, OPEN_DELIVERY_STATUSES)));
  const clash = open.filter((o) => o.id !== exceptDeliveryId);
  if (clash.length) reasons.push(`Driver is already assigned to ${clash.map((c) => c.ref).join(', ')}.`);
  return { driver: d.driver, user: d.user, eligible: reasons.length === 0, reasons };
}

export async function truckOptionsForLoad(tx: Executor, loadKg: string) {
  const settings = await getSettings(tx);
  const fleet = await loadTruckCandidates(tx);
  const pct = settings.dispatch.loadingLimitPercent;
  const evaluations = fleet.map((t) => evaluateTruck(t, loadKg, pct));
  const rec = recommendTruck(fleet, loadKg, pct);
  return {
    loadKg,
    recommendedTruckId: rec?.truck.id ?? null,
    trucks: evaluations.map((e) => ({
      id: e.truck.id,
      code: e.truck.code,
      registrationNumber: e.truck.registrationNumber,
      capacityKg: e.truck.capacityKg,
      usableCapacityKg: e.usableCapacityKg,
      remainingKg: e.remainingKg,
      utilizationPercent: e.utilizationPercent,
      available: e.available,
      fits: e.fits,
      reasons: e.reasons,
      warnings: e.warnings,
      defaultDriverId: (e.truck as any).defaultDriverId ?? null,
    })),
  };
}

/* --------------------------------------------------------- planning trips */

export interface PlanDeliveryInput {
  groupId?: number | null;
  orderId?: number | null;
  truckId: number;
  driverId?: number | null;
  plannedDate?: string | null;
  departureTime?: string | null;
  acknowledgeWarnings?: boolean;
}

async function recordDeliveryHistory(
  tx: Executor,
  deliveryId: number,
  from: string | null,
  to: string,
  actorId: number | null,
  notes?: string | null,
  stopId?: number | null,
  lat?: number | null,
  lng?: number | null,
) {
  await tx.insert(deliveryStatusHistory).values({
    deliveryId,
    stopId: stopId ?? null,
    fromStatus: from,
    toStatus: to,
    actorId,
    notes: notes ?? null,
    latitude: lat != null ? lat.toFixed(6) : null,
    longitude: lng != null ? lng.toFixed(6) : null,
  });
}
export { recordDeliveryHistory };

/**
 * Creates a delivery trip for a confirmed group or a single order: validates
 * readiness, truck capacity (hard limit) and availability, driver eligibility,
 * plans the route, creates ordered stops and marks orders ASSIGNED.
 */
export async function planDelivery(tx: Executor, actor: AuthContext, input: PlanDeliveryInput) {
  if (!!input.groupId === !!input.orderId) throw badRequest('Plan either a delivery group or a single order.');
  const settings = await getSettings(tx);
  let group: typeof deliveryGroups.$inferSelect | null = null;
  let orderIds: number[];
  if (input.groupId) {
    group = await lockGroup(tx, input.groupId);
    if (group.status !== 'CONFIRMED') throw unprocessable(`${group.reference} is not awaiting a truck.`, 'GROUP_STATE');
    orderIds = await activeGroupOrderIds(tx, group.id);
    if (orderIds.length < 2) throw unprocessable('A grouped delivery needs at least two orders.', 'INVALID_GROUP');
  } else {
    orderIds = [input.orderId!];
    await assertNotGroupedOrOnTrip(tx, orderIds);
  }
  const members = await loadPlanningOrders(tx, orderIds, true);
  if (members.length !== orderIds.length) throw notFound('Order');
  const notReady = members.filter((m) => !DISPATCHABLE_STATUSES.includes(m.status as never));
  if (notReady.length) {
    throw unprocessable(
      `These orders are not ready for dispatch yet: ${notReady.map((m) => `${m.orderNumber} (${m.status.replace(/_/g, ' ').toLowerCase()})`).join(', ')}.`,
      'NOT_READY',
    );
  }
  if (members.some((m) => m.lat === null || m.lng === null)) throw unprocessable('Every order needs a mapped location.', 'NO_COORDINATES');

  const totalWeight = sumWeightsKg(members.map((m) => m.weightKg));
  const [truckCandidate] = await loadTruckCandidates(tx, input.truckId);
  if (!truckCandidate) throw notFound('Truck');
  const evaln = evaluateTruck(truckCandidate, totalWeight, settings.dispatch.loadingLimitPercent);
  if (!evaln.available || !evaln.fits) {
    throw unprocessable(`Truck ${truckCandidate.code} cannot take this delivery: ${evaln.reasons.join(' ')}`, 'TRUCK_UNSUITABLE', { evaluation: evaln });
  }
  if (evaln.warnings.length && !input.acknowledgeWarnings) {
    throw conflict('Please review the truck allocation warnings.', 'TRUCK_WARNINGS', { warnings: evaln.warnings.map((w) => ({ message: w })) });
  }

  const plannedDate = input.plannedDate ?? group?.plannedDate ?? members[0].preferredDate ?? kigaliToday();
  if (plannedDate < kigaliToday()) throw badRequest('The planned date cannot be in the past.');

  let driverInfo: Awaited<ReturnType<typeof evaluateDriver>> | null = null;
  if (input.driverId) {
    driverInfo = await evaluateDriver(tx, input.driverId, plannedDate);
    if (!driverInfo.eligible) throw unprocessable(`Driver cannot be assigned: ${driverInfo.reasons.join(' ')}`, 'DRIVER_INELIGIBLE');
  }

  const depot = await getDefaultDepot(tx, truckCandidate.branchId);
  const route = await planRoute(
    { lat: Number(depot.latitude), lng: Number(depot.longitude) },
    members.map((m) => ({ id: m.id, lat: m.lat!, lng: m.lng!, windowStart: m.windowStart, windowEnd: m.windowEnd })),
    settings,
    input.departureTime ?? undefined,
  );

  const reference = await nextReference(tx, 'delivery');
  const status = input.driverId ? 'SCHEDULED' : 'AWAITING_DRIVER';
  const [delivery] = await tx
    .insert(deliveries)
    .values({
      reference,
      groupId: group?.id ?? null,
      branchId: depot.id,
      truckId: truckCandidate.id,
      driverId: input.driverId ?? null,
      status,
      plannedDate,
      plannedDeparture: input.departureTime ?? settings.dispatch.defaultDepartureTime,
      totalWeightKg: totalWeight,
      totalQuantity: members.reduce((s, m) => s + m.totalQuantity, 0),
      totalValue: sumMoney(members.map((m) => m.total)),
      routeDistanceKm: route.plan.totalDistanceKm.toFixed(2),
      routeDurationMin: route.plan.totalDurationMinutes,
      routeSource: route.source,
      routeGeometry: route.geometry,
      depotLat: depot.latitude,
      depotLng: depot.longitude,
      createdById: actor.user.id,
      truckAssignedById: actor.user.id,
      driverAssignedById: input.driverId ? actor.user.id : null,
      driverAssignedAt: input.driverId ? new Date() : null,
    })
    .returning();

  await tx.insert(deliveryStops).values(
    route.plan.stops.map((s) => ({
      deliveryId: delivery.id,
      orderId: s.id,
      sequence: s.sequence,
      legDistanceKm: s.legDistanceKm.toFixed(2),
      plannedArrival: s.arrivalTime,
    })),
  );
  for (const m of members) {
    await setOrderStatusSystem(tx, m.id, 'ASSIGNED', actor.user.id, `Assigned to ${reference} (truck ${truckCandidate.code})`);
  }
  if (group) await tx.update(deliveryGroups).set({ status: 'PLANNED', plannedDate, updatedAt: new Date() }).where(eq(deliveryGroups.id, group.id));
  await recordDeliveryHistory(tx, delivery.id, null, status, actor.user.id, `Planned with truck ${truckCandidate.code}${driverInfo ? `, driver ${driverInfo.user.fullName}` : ''}`);
  await audit(tx, actor, {
    action: 'delivery.plan',
    entityType: 'delivery',
    entityId: delivery.id,
    summary: `${reference} planned for ${plannedDate}: ${group ? group.reference : members[0].orderNumber}, truck ${truckCandidate.code} (${truckCandidate.capacityKg} kg) carrying ${formatWeight(totalWeight)}${driverInfo ? `, driver ${driverInfo.user.fullName}` : ''}`,
    changes: { truckId: truckCandidate.id, driverId: input.driverId ?? null, orderIds, routeSource: route.source, distanceKm: route.plan.totalDistanceKm },
  });

  for (const s of route.plan.stops) {
    const m = members.find((x) => x.id === s.id)!;
    await notifyOrderCustomer(tx, { id: m.id, customerId: m.customerId, orderNumber: m.orderNumber }, 'DELIVERY_SCHEDULED', { date: plannedDate, eta: s.arrivalTime });
    if (driverInfo) {
      await notifyOrderCustomer(tx, { id: m.id, customerId: m.customerId, orderNumber: m.orderNumber }, 'DRIVER_ASSIGNED', { driverName: driverInfo.user.fullName, truck: truckCandidate.registrationNumber });
    }
  }
  if (driverInfo) {
    await notifyUser(tx, driverInfo.user.id, 'DRIVER_TRIP_ASSIGNED', { deliveryReference: reference, date: plannedDate, stops: members.length, truck: truckCandidate.registrationNumber }, { link: `/driver/trips/${delivery.id}` });
  }
  return { delivery, routeNote: route.note };
}

async function lockDelivery(tx: Executor, deliveryId: number) {
  const [d] = await tx.select().from(deliveries).where(eq(deliveries.id, deliveryId)).for('update');
  if (!d) throw notFound('Delivery');
  return d;
}
export { lockDelivery };

async function deliveryOrders(tx: Executor, deliveryId: number) {
  return tx
    .select({ id: orders.id, customerId: orders.customerId, orderNumber: orders.orderNumber })
    .from(deliveryStops)
    .innerJoin(orders, eq(orders.id, deliveryStops.orderId))
    .where(and(eq(deliveryStops.deliveryId, deliveryId), eq(deliveryStops.active, true)));
}

export async function assignDriver(tx: Executor, actor: AuthContext, deliveryId: number, driverId: number) {
  const d = await lockDelivery(tx, deliveryId);
  if (!['AWAITING_DRIVER', 'SCHEDULED'].includes(d.status)) throw unprocessable('Drivers can only be (re)assigned before the trip starts.', 'DELIVERY_STATE');
  if (d.driverId === driverId) throw badRequest('This driver is already assigned.');
  const info = await evaluateDriver(tx, driverId, d.plannedDate, d.id);
  if (!info.eligible) throw unprocessable(`Driver cannot be assigned: ${info.reasons.join(' ')}`, 'DRIVER_INELIGIBLE');
  const prev = d.driverId;
  await tx
    .update(deliveries)
    .set({ driverId, status: 'SCHEDULED', driverAssignedById: actor.user.id, driverAssignedAt: new Date(), updatedAt: new Date() })
    .where(eq(deliveries.id, d.id));
  await recordDeliveryHistory(tx, d.id, d.status, 'SCHEDULED', actor.user.id, `Driver ${info.user.fullName} assigned${prev ? ' (reassigned)' : ''}`);
  const [truck] = await tx.select().from(trucks).where(eq(trucks.id, d.truckId));
  await audit(tx, actor, {
    action: prev ? 'delivery.reassign_driver' : 'delivery.assign_driver',
    entityType: 'delivery',
    entityId: d.id,
    summary: `${d.reference}: driver ${info.user.fullName} ${prev ? 'reassigned' : 'assigned'}`,
    changes: { from: prev, to: driverId },
  });
  const ords = await deliveryOrders(tx, d.id);
  for (const o of ords) await notifyOrderCustomer(tx, o, 'DRIVER_ASSIGNED', { driverName: info.user.fullName, truck: truck?.registrationNumber });
  await notifyUser(tx, info.user.id, 'DRIVER_TRIP_ASSIGNED', { deliveryReference: d.reference, date: d.plannedDate, stops: ords.length, truck: truck?.registrationNumber }, { link: `/driver/trips/${d.id}` });
  if (prev) {
    const [pd] = await tx.select({ userId: drivers.userId }).from(drivers).where(eq(drivers.id, prev));
    if (pd) await tx.insert(notifications).values({ userId: pd.userId, event: 'DRIVER_TRIP_ASSIGNED', title: `Trip ${d.reference} reassigned`, body: `Trip ${d.reference} has been reassigned to another driver.`, severity: 'warning' });
  }
}

export async function changeTruck(tx: Executor, actor: AuthContext, deliveryId: number, truckId: number, acknowledgeWarnings = false) {
  const d = await lockDelivery(tx, deliveryId);
  if (!['AWAITING_DRIVER', 'SCHEDULED'].includes(d.status)) throw unprocessable('The truck can only be changed before the trip starts.', 'DELIVERY_STATE');
  if (d.truckId === truckId) throw badRequest('This truck is already assigned.');
  const settings = await getSettings(tx);
  const [cand] = await loadTruckCandidates(tx, truckId);
  if (!cand) throw notFound('Truck');
  const e = evaluateTruck(cand, d.totalWeightKg, settings.dispatch.loadingLimitPercent);
  if (!e.available || !e.fits) throw unprocessable(`Truck ${cand.code} cannot take this delivery: ${e.reasons.join(' ')}`, 'TRUCK_UNSUITABLE');
  if (e.warnings.length && !acknowledgeWarnings) throw conflict('Please review the truck allocation warnings.', 'TRUCK_WARNINGS', { warnings: e.warnings.map((w) => ({ message: w })) });
  await tx.update(deliveries).set({ truckId, truckAssignedById: actor.user.id, updatedAt: new Date() }).where(eq(deliveries.id, d.id));
  await recordDeliveryHistory(tx, d.id, d.status, d.status, actor.user.id, `Truck changed to ${cand.code}`);
  await audit(tx, actor, { action: 'delivery.change_truck', entityType: 'delivery', entityId: d.id, summary: `${d.reference}: truck changed to ${cand.code}`, changes: { from: d.truckId, to: truckId } });
}

export async function replanRoute(tx: Executor, actor: AuthContext, deliveryId: number, departureTime?: string | null) {
  const d = await lockDelivery(tx, deliveryId);
  if (!['AWAITING_DRIVER', 'SCHEDULED'].includes(d.status)) throw unprocessable('Routes can only be re-planned before the trip starts.', 'DELIVERY_STATE');
  const settings = await getSettings(tx);
  const stops = await tx.select().from(deliveryStops).where(and(eq(deliveryStops.deliveryId, d.id), eq(deliveryStops.active, true)));
  const members = await loadPlanningOrders(tx, stops.map((s) => s.orderId));
  const route = await planRoute(
    { lat: Number(d.depotLat), lng: Number(d.depotLng) },
    members.map((m) => ({ id: m.id, lat: m.lat!, lng: m.lng!, windowStart: m.windowStart, windowEnd: m.windowEnd })),
    settings,
    departureTime ?? d.plannedDeparture ?? undefined,
  );
  for (const s of route.plan.stops) {
    await tx
      .update(deliveryStops)
      .set({ sequence: s.sequence, legDistanceKm: s.legDistanceKm.toFixed(2), plannedArrival: s.arrivalTime })
      .where(and(eq(deliveryStops.deliveryId, d.id), eq(deliveryStops.orderId, s.id)));
  }
  await tx
    .update(deliveries)
    .set({
      routeDistanceKm: route.plan.totalDistanceKm.toFixed(2),
      routeDurationMin: route.plan.totalDurationMinutes,
      routeSource: route.source,
      routeGeometry: route.geometry,
      plannedDeparture: departureTime ?? d.plannedDeparture,
      updatedAt: new Date(),
    })
    .where(eq(deliveries.id, d.id));
  await audit(tx, actor, { action: 'delivery.replan', entityType: 'delivery', entityId: d.id, summary: `${d.reference}: route re-planned (${route.plan.totalDistanceKm} km, ${route.source.toLowerCase().replace('_', ' ')})` });
  return route;
}

/** Cancels a not-yet-started trip: orders go back to Ready for Dispatch and the group to Confirmed. */
export async function cancelDelivery(tx: Executor, actor: AuthContext, deliveryId: number, reason: string) {
  if (!reason?.trim()) throw badRequest('A reason is required.');
  const d = await lockDelivery(tx, deliveryId);
  if (!['AWAITING_DRIVER', 'SCHEDULED'].includes(d.status)) throw unprocessable('Only trips that have not started can be cancelled.', 'DELIVERY_STATE');
  const stops = await tx.select().from(deliveryStops).where(and(eq(deliveryStops.deliveryId, d.id), eq(deliveryStops.active, true)));
  await tx.update(deliveryStops).set({ active: false, status: 'REMOVED' }).where(and(eq(deliveryStops.deliveryId, d.id), eq(deliveryStops.active, true)));
  for (const s of stops) await setOrderStatusSystem(tx, s.orderId, 'READY_FOR_DISPATCH', actor.user.id, `Trip ${d.reference} cancelled: ${reason}`);
  if (d.groupId) await tx.update(deliveryGroups).set({ status: 'CONFIRMED', updatedAt: new Date() }).where(eq(deliveryGroups.id, d.groupId));
  await tx.update(deliveries).set({ status: 'CANCELLED', cancelledReason: reason, updatedAt: new Date() }).where(eq(deliveries.id, d.id));
  await recordDeliveryHistory(tx, d.id, d.status, 'CANCELLED', actor.user.id, reason);
  await audit(tx, actor, { action: 'delivery.cancel', entityType: 'delivery', entityId: d.id, summary: `${d.reference} cancelled: ${reason}` });
}

/**
 * Removes a pending stop from a trip that is already under way. Requires
 * dispatch.override. The order is marked Failed Delivery so it can be
 * rescheduled — it is never silently re-routed.
 */
export async function removeStopInProgress(tx: Executor, actor: AuthContext, deliveryId: number, stopId: number, reason: string) {
  if (!actor.permissions.has('dispatch.override')) throw forbidden('Changing a trip in progress requires the dispatch override permission.');
  if (!reason?.trim()) throw badRequest('A reason is required.');
  const d = await lockDelivery(tx, deliveryId);
  if (d.status !== 'IN_PROGRESS') throw unprocessable('This trip is not in progress.', 'DELIVERY_STATE');
  const [s] = await tx.select().from(deliveryStops).where(and(eq(deliveryStops.id, stopId), eq(deliveryStops.deliveryId, d.id))).for('update');
  if (!s || !s.active || !['PENDING', 'ARRIVED'].includes(s.status)) throw unprocessable('Only pending stops can be removed.', 'STOP_STATE');
  await tx.update(deliveryStops).set({ status: 'FAILED', active: false, completedAt: new Date(), failureReason: 'OTHER', notes: `Removed by dispatcher: ${reason}`, recordedById: actor.user.id }).where(eq(deliveryStops.id, s.id));
  await setOrderStatusSystem(tx, s.orderId, 'FAILED_DELIVERY', actor.user.id, `Removed from ${d.reference} by dispatcher: ${reason}`);
  if (d.groupId) await deactivateLinks(tx, d.groupId, [s.orderId], actor.user.id, 'Removed from trip in progress');
  await recordDeliveryHistory(tx, d.id, 'PENDING', 'FAILED', actor.user.id, `Stop removed by dispatcher: ${reason}`, s.id);
  await audit(tx, actor, { action: 'delivery.override_remove_stop', entityType: 'delivery', entityId: d.id, summary: `${d.reference}: stop for order #${s.orderId} removed during trip — ${reason}` });
  const { finalizeIfDone } = await import('./driver');
  await finalizeIfDone(tx, d.id, actor.user.id);
}

export async function setTruckStatus(
  tx: Executor,
  actor: AuthContext,
  truckId: number,
  patch: { operationalStatus?: string; maintenanceStatus?: string },
) {
  const [t] = await tx.select().from(trucks).where(eq(trucks.id, truckId)).for('update');
  if (!t) throw notFound('Truck');
  const goingUnavailable =
    (patch.operationalStatus && patch.operationalStatus !== 'ACTIVE' && t.operationalStatus === 'ACTIVE') ||
    (patch.maintenanceStatus === 'IN_MAINTENANCE' && t.maintenanceStatus !== 'IN_MAINTENANCE');
  if (goingUnavailable) {
    const [open] = await tx
      .select({ ref: deliveries.reference, status: deliveries.status })
      .from(deliveries)
      .where(and(eq(deliveries.truckId, truckId), inArray(deliveries.status, OPEN_DELIVERY_STATUSES)));
    if (open)
      throw unprocessable(`Truck ${t.code} is booked on ${open.ref}. Change the truck on that trip (or complete it) first.`, 'TRUCK_BOOKED');
  }
  return { truck: t, goingUnavailable };
}

export const _internals = { assertNotGroupedOrOnTrip, activeGroupOrderIds, deactivateLinks };
