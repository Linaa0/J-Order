import { Router } from 'express';
import { and, asc, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  evaluateTruck,
  OPEN_DELIVERY_STATUSES,
  recommendTruck,
  sumMoney,
  sumWeightsKg,
  validateGroupComposition,
  timeToMinutes,
} from '@jgo/shared';
import { getDb } from '../../db/client';
import {
  customers,
  deliveries,
  deliveryGroups,
  deliveryIssues,
  deliveryStatusHistory,
  deliveryStops,
  driverLocations,
  drivers,
  orders,
  trucks,
  users,
} from '../../db/schema';
import { notFound } from '../../lib/errors';
import { idParam, isoDate, optionalText, parse, timeHHMM } from '../../lib/validate';
import { kigaliDayStartUtc, kigaliMinutesNow, kigaliToday } from '../../lib/time';
import { authOf, withTx } from '../../http/util';
import { requirePermission } from '../../http/auth';
import {
  addOrdersToGroup,
  assignDriver,
  cancelDelivery,
  changeTruck,
  createGroup,
  dissolveGroup,
  getDefaultDepot,
  getSuggestions,
  groupingOptions,
  loadGroupsWithOrders,
  loadTruckCandidates,
  loadUngroupedPlannableOrders,
  mergeGroups,
  planDelivery,
  removeOrderFromGroup,
  removeStopInProgress,
  replanRoute,
  splitGroup,
  truckOptionsForLoad,
} from '../../services/dispatch';
import { resolveIssue } from '../../services/driver';
import { getSettings } from '../../services/settings';

export const adminDispatchRouter = Router();
const view = requirePermission('dispatch.view');
const manage = requirePermission('dispatch.manage_groups');
const assign = requirePermission('dispatch.assign');

/* -------------------------------------------------------------- helpers */

async function openDeliveries(statuses: string[] = OPEN_DELIVERY_STATUSES, since?: Date) {
  const db = getDb();
  const rows = await db
    .select({ d: deliveries, truck: trucks, driverName: users.fullName, driverPhone: drivers.phone, groupRef: deliveryGroups.reference })
    .from(deliveries)
    .innerJoin(trucks, eq(trucks.id, deliveries.truckId))
    .leftJoin(drivers, eq(drivers.id, deliveries.driverId))
    .leftJoin(users, eq(users.id, drivers.userId))
    .leftJoin(deliveryGroups, eq(deliveryGroups.id, deliveries.groupId))
    .where(and(inArray(deliveries.status, statuses as never), since ? gte(deliveries.completedAt, since) : undefined))
    .orderBy(asc(deliveries.plannedDate), asc(deliveries.id));
  const ids = rows.map((r) => r.d.id);
  const stops = ids.length
    ? await db
        .select({ s: deliveryStops, orderNumber: orders.orderNumber, customerName: customers.displayName, lat: orders.latitude, lng: orders.longitude, address: orders.deliveryAddressLine, weight: orders.totalWeightKg, windowEnd: orders.preferredWindowEnd })
        .from(deliveryStops)
        .innerJoin(orders, eq(orders.id, deliveryStops.orderId))
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(inArray(deliveryStops.deliveryId, ids))
        .orderBy(asc(deliveryStops.sequence))
    : [];
  const driverIds = rows.map((r) => r.d.driverId).filter(Boolean) as number[];
  const locs = driverIds.length
    ? await db
        .selectDistinctOn([driverLocations.driverId], { driverId: driverLocations.driverId, lat: driverLocations.latitude, lng: driverLocations.longitude, accuracyM: driverLocations.accuracyM, recordedAt: driverLocations.recordedAt, receivedAt: driverLocations.receivedAt })
        .from(driverLocations)
        .where(inArray(driverLocations.driverId, driverIds))
        .orderBy(driverLocations.driverId, desc(driverLocations.receivedAt))
    : [];
  const today = kigaliToday();
  const nowMin = kigaliMinutesNow();
  return rows.map((r) => {
    const st = stops.filter((s) => s.s.deliveryId === r.d.id && s.s.status !== 'REMOVED');
    const next = st.find((s) => s.s.status === 'PENDING' || s.s.status === 'ARRIVED');
    // Delayed = trip should have started / next stop's planned arrival has passed (real schedule vs real clock).
    let delayedReason: string | null = null;
    if (r.d.status !== 'IN_PROGRESS' && r.d.plannedDate < today) delayedReason = 'Planned date has passed';
    else if (r.d.status === 'SCHEDULED' && r.d.plannedDate === today && r.d.plannedDeparture && nowMin > timeToMinutes(r.d.plannedDeparture) + 30)
      delayedReason = 'Not started 30+ min after planned departure';
    else if (r.d.status === 'IN_PROGRESS' && next?.s.plannedArrival && r.d.plannedDate === today && nowMin > timeToMinutes(next.s.plannedArrival) + 30)
      delayedReason = `Running late for stop ${next.s.sequence}`;
    const loc = locs.find((l) => l.driverId === r.d.driverId);
    return {
      ...r.d,
      truck: { id: r.truck.id, code: r.truck.code, registrationNumber: r.truck.registrationNumber, capacityKg: r.truck.capacityKg },
      driver: r.d.driverId ? { id: r.d.driverId, name: r.driverName, phone: r.driverPhone } : null,
      groupReference: r.groupRef,
      utilizationPercent: Math.round((Number(r.d.totalWeightKg) / r.truck.capacityKg) * 1000) / 10,
      stops: st.map((s) => ({ ...s.s, orderNumber: s.orderNumber, customerName: s.customerName, lat: Number(s.lat), lng: Number(s.lng), address: s.address, weightKg: s.weight, windowEnd: s.windowEnd })),
      completedStops: st.filter((s) => s.s.status === 'DELIVERED' || s.s.status === 'FAILED').length,
      delayedReason,
      // Only real coordinates shared by the driver's device; never simulated.
      lastLocation: loc && r.d.status === 'IN_PROGRESS' ? { ...loc, stale: Date.now() - new Date(loc.receivedAt).getTime() > 10 * 60_000 } : null,
    };
  });
}

async function fleetStatus() {
  const db = getDb();
  const t = await db
    .select({ t: trucks, defaultDriver: users.fullName })
    .from(trucks)
    .leftJoin(drivers, eq(drivers.id, trucks.defaultDriverId))
    .leftJoin(users, eq(users.id, drivers.userId))
    .where(sql`${trucks.operationalStatus} <> 'RETIRED'`)
    .orderBy(asc(trucks.capacityKg), asc(trucks.code));
  const open = await db
    .select({ id: deliveries.id, truckId: deliveries.truckId, driverId: deliveries.driverId, reference: deliveries.reference, status: deliveries.status })
    .from(deliveries)
    .where(inArray(deliveries.status, OPEN_DELIVERY_STATUSES));
  const d = await db
    .select({ d: drivers, name: users.fullName, userStatus: users.status })
    .from(drivers)
    .innerJoin(users, eq(users.id, drivers.userId))
    .orderBy(asc(users.fullName));
  const today = kigaliToday();
  return {
    trucks: t.map((r) => {
      const trip = open.find((o) => o.truckId === r.t.id);
      const state =
        r.t.operationalStatus !== 'ACTIVE' ? 'OUT_OF_SERVICE' : r.t.maintenanceStatus === 'IN_MAINTENANCE' ? 'MAINTENANCE' : trip?.status === 'IN_PROGRESS' ? 'ON_TRIP' : trip ? 'BOOKED' : 'AVAILABLE';
      return { ...r.t, defaultDriverName: r.defaultDriver, state, currentDelivery: trip ?? null };
    }),
    drivers: d.map((r) => {
      const trip = open.find((o) => o.driverId === r.d.id);
      const licenceExpired = !!r.d.licenseExpiry && r.d.licenseExpiry < today;
      const state = r.userStatus !== 'ACTIVE' || r.d.status === 'SUSPENDED' ? 'SUSPENDED' : r.d.status === 'OFF_DUTY' ? 'OFF_DUTY' : licenceExpired ? 'LICENCE_EXPIRED' : trip?.status === 'IN_PROGRESS' ? 'ON_TRIP' : trip ? 'BOOKED' : 'AVAILABLE';
      return { id: r.d.id, name: r.name, phone: r.d.phone, status: r.d.status, licenseExpiry: r.d.licenseExpiry, defaultTruckId: r.d.defaultTruckId, state, currentDelivery: trip ?? null };
    }),
  };
}

/* ---------------------------------------------------------------- board */

/** Everything the dispatcher needs on one screen. */
adminDispatchRouter.get('/board', view, async (_req, res) => {
  const db = getDb();
  const settings = await getSettings();
  const [suggestions, confirmed, active, fleet, depot, issues, completedToday] = await Promise.all([
    getSuggestions(db),
    loadGroupsWithOrders(db, ['CONFIRMED']),
    openDeliveries(),
    fleetStatus(),
    getDefaultDepot(db).catch(() => null),
    db
      .select({ i: deliveryIssues, reporter: users.fullName, ref: deliveries.reference })
      .from(deliveryIssues)
      .innerJoin(users, eq(users.id, deliveryIssues.reportedById))
      .innerJoin(deliveries, eq(deliveries.id, deliveryIssues.deliveryId))
      .where(isNull(deliveryIssues.resolvedAt))
      .orderBy(desc(deliveryIssues.id)),
    openDeliveries(['COMPLETED', 'PARTIALLY_COMPLETED'], kigaliDayStartUtc(kigaliToday())),
  ]);
  const fleetCands = await loadTruckCandidates(db);
  const pct = settings.dispatch.loadingLimitPercent;
  const awaitingTruck = confirmed.map((g) => {
    const weight = sumWeightsKg(g.orders.map((o) => o.weightKg));
    const rec = recommendTruck(fleetCands, weight, pct);
    const check = validateGroupComposition(g.orders, groupingOptions(settings, fleetCands));
    return {
      ...g,
      totalWeightKg: weight,
      totalQuantity: g.orders.reduce((s, o) => s + o.totalQuantity, 0),
      totalValue: sumMoney(g.orders.map((o) => o.total)),
      allReady: g.orders.every((o) => o.status === 'READY_FOR_DISPATCH'),
      warnings: check.warnings,
      recommendedTruck: rec ? { id: rec.truck.id, code: rec.truck.code, registrationNumber: rec.truck.registrationNumber, capacityKg: rec.truck.capacityKg, utilizationPercent: rec.utilizationPercent } : null,
    };
  });
  res.json({
    settings: { dispatch: settings.dispatch, truckCapacities: settings.truckCapacities },
    depot: depot ? { id: depot.id, name: depot.name, lat: Number(depot.latitude), lng: Number(depot.longitude) } : null,
    suggestions,
    awaitingTruck,
    awaitingDriver: active.filter((d) => d.status === 'AWAITING_DRIVER'),
    scheduled: active.filter((d) => d.status === 'SCHEDULED'),
    inProgress: active.filter((d) => d.status === 'IN_PROGRESS'),
    delayed: active.filter((d) => d.delayedReason),
    completedToday,
    fleet,
    issues: issues.map((i) => ({ ...i.i, reporter: i.reporter, deliveryReference: i.ref })),
  });
});

adminDispatchRouter.get('/suggestions', view, async (_req, res) => {
  res.json(await getSuggestions(getDb()));
});

adminDispatchRouter.get('/fleet-status', view, async (_req, res) => {
  res.json(await fleetStatus());
});

/* --------------------------------------------------------------- groups */

adminDispatchRouter.get('/groups', view, async (req, res) => {
  const statuses = typeof req.query.status === 'string' ? req.query.status.split(',') : ['CONFIRMED', 'PLANNED', 'IN_PROGRESS', 'COMPLETED'];
  const groups = await loadGroupsWithOrders(getDb(), statuses);
  const ids = groups.map((g) => g.id);
  const trips = ids.length
    ? await getDb()
        .select({ groupId: deliveries.groupId, id: deliveries.id, reference: deliveries.reference, status: deliveries.status, truckCode: trucks.code, truckReg: trucks.registrationNumber, driverName: users.fullName })
        .from(deliveries)
        .innerJoin(trucks, eq(trucks.id, deliveries.truckId))
        .leftJoin(drivers, eq(drivers.id, deliveries.driverId))
        .leftJoin(users, eq(users.id, drivers.userId))
        .where(and(inArray(deliveries.groupId, ids), sql`${deliveries.status} <> 'CANCELLED'`))
    : [];
  res.json({
    groups: groups.slice(0, 200).map((g) => ({
      ...g,
      totalWeightKg: sumWeightsKg(g.orders.map((o) => o.weightKg)),
      totalQuantity: g.orders.reduce((s, o) => s + o.totalQuantity, 0),
      totalValue: sumMoney(g.orders.map((o) => o.total)),
      delivery: trips.find((t) => t.groupId === g.id) ?? null,
    })),
  });
});

adminDispatchRouter.get('/groups/:id', view, async (req, res) => {
  const id = parse(idParam, req.params.id);
  const db = getDb();
  const [g] = await db.select().from(deliveryGroups).where(eq(deliveryGroups.id, id));
  if (!g) throw notFound('Delivery group');
  const [full] = (await loadGroupsWithOrders(db, [g.status])).filter((x) => x.id === id);
  const weight = sumWeightsKg(full.orders.map((o) => o.weightKg));
  const settings = await getSettings();
  const fleetCands = await loadTruckCandidates(db);
  const [trip] = await db.select().from(deliveries).where(and(eq(deliveries.groupId, id), sql`${deliveries.status} <> 'CANCELLED'`)).orderBy(desc(deliveries.id));
  const audit = await db.execute(sql`select a.*, u.full_name as actor from audit_logs a left join users u on u.id = a.actor_id where a.entity_type = 'delivery_group' and a.entity_id = ${String(id)} order by a.id desc limit 50`);
  res.json({
    group: {
      ...full,
      totalWeightKg: weight,
      totalQuantity: full.orders.reduce((s, o) => s + o.totalQuantity, 0),
      totalValue: sumMoney(full.orders.map((o) => o.total)),
      composition: validateGroupComposition(full.orders, groupingOptions(settings, fleetCands)),
      truckOptions: fleetCands.map((t) => evaluateTruck(t, weight, settings.dispatch.loadingLimitPercent)),
      delivery: trip ?? null,
      auditTrail: (audit as unknown as { rows: unknown[] }).rows,
    },
  });
});

const ack = z.boolean().optional();

adminDispatchRouter.post('/groups', manage, async (req, res) => {
  const a = authOf(req);
  const input = parse(z.object({ orderIds: z.array(z.number().int().positive()).min(2), notes: optionalText(500), source: z.enum(['SUGGESTED', 'MANUAL']).optional(), acknowledgeWarnings: ack }), req.body);
  const group = await withTx((tx) => createGroup(tx, a, input));
  res.status(201).json({ group });
});

adminDispatchRouter.post('/groups/:id/orders', manage, async (req, res) => {
  const a = authOf(req);
  const input = parse(z.object({ orderIds: z.array(z.number().int().positive()).min(1), acknowledgeWarnings: ack }), req.body);
  await withTx((tx) => addOrdersToGroup(tx, a, parse(idParam, req.params.id), input.orderIds, !!input.acknowledgeWarnings));
  res.json({ ok: true });
});

adminDispatchRouter.delete('/groups/:id/orders/:orderId', manage, async (req, res) => {
  const a = authOf(req);
  const reason = typeof req.query.reason === 'string' && req.query.reason.trim() ? req.query.reason.trim().slice(0, 300) : 'Removed by dispatcher';
  const result = await withTx((tx) => removeOrderFromGroup(tx, a, parse(idParam, req.params.id), parse(idParam, req.params.orderId), reason));
  res.json(result);
});

adminDispatchRouter.post('/groups/:id/split', manage, async (req, res) => {
  const a = authOf(req);
  const input = parse(z.object({ orderIds: z.array(z.number().int().positive()).min(2), acknowledgeWarnings: ack }), req.body);
  const group = await withTx((tx) => splitGroup(tx, a, parse(idParam, req.params.id), input.orderIds, !!input.acknowledgeWarnings));
  res.status(201).json({ group });
});

adminDispatchRouter.post('/groups/merge', manage, async (req, res) => {
  const a = authOf(req);
  const input = parse(z.object({ groupIds: z.array(z.number().int().positive()).min(2), acknowledgeWarnings: ack }), req.body);
  const group = await withTx((tx) => mergeGroups(tx, a, input.groupIds, !!input.acknowledgeWarnings));
  res.json({ group });
});

adminDispatchRouter.post('/groups/:id/dissolve', manage, async (req, res) => {
  const a = authOf(req);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
  await withTx((tx) => dissolveGroup(tx, a, parse(idParam, req.params.id), reason));
  res.json({ ok: true });
});

/** Truck options (with recommendation) for a given load or group. */
adminDispatchRouter.get('/truck-options', view, async (req, res) => {
  const { weightKg } = parse(z.object({ weightKg: z.string().regex(/^\d+(\.\d+)?$/) }), req.query);
  res.json(await truckOptionsForLoad(getDb(), weightKg));
});

adminDispatchRouter.get('/eligible-drivers', view, async (req, res) => {
  const date = parse(isoDate.optional(), req.query.date) ?? kigaliToday();
  const fleet = await fleetStatus();
  res.json({
    drivers: fleet.drivers.map((d) => ({
      ...d,
      eligible: d.state === 'AVAILABLE' && (!d.licenseExpiry || d.licenseExpiry >= date),
    })),
  });
});

/* ----------------------------------------------------------- deliveries */

adminDispatchRouter.get('/deliveries', view, async (req, res) => {
  const statuses = typeof req.query.status === 'string' && req.query.status ? req.query.status.split(',') : ['AWAITING_DRIVER', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'PARTIALLY_COMPLETED', 'CANCELLED'];
  const list = await openDeliveries(statuses);
  res.json({ deliveries: list.reverse().slice(0, 300) });
});

adminDispatchRouter.get('/deliveries/:id', view, async (req, res) => {
  const id = parse(idParam, req.params.id);
  const db = getDb();
  const [d] = await db.select({ status: deliveries.status }).from(deliveries).where(eq(deliveries.id, id));
  if (!d) throw notFound('Delivery');
  const [full] = (await openDeliveries([d.status])).filter((x) => x.id === id);
  const history = await db
    .select({ h: deliveryStatusHistory, actor: users.fullName })
    .from(deliveryStatusHistory)
    .leftJoin(users, eq(users.id, deliveryStatusHistory.actorId))
    .where(eq(deliveryStatusHistory.deliveryId, id))
    .orderBy(asc(deliveryStatusHistory.id));
  const issues = await db.select().from(deliveryIssues).where(eq(deliveryIssues.deliveryId, id)).orderBy(desc(deliveryIssues.id));
  const trail = await db
    .select({ lat: driverLocations.latitude, lng: driverLocations.longitude, at: driverLocations.recordedAt })
    .from(driverLocations)
    .where(eq(driverLocations.deliveryId, id))
    .orderBy(asc(driverLocations.recordedAt))
    .limit(2000);
  const people = await db.execute(sql`
    select (select full_name from users where id = d.created_by_id) as created_by,
           (select full_name from users where id = d.truck_assigned_by_id) as truck_assigned_by,
           (select full_name from users where id = d.driver_assigned_by_id) as driver_assigned_by
    from deliveries d where d.id = ${id}`);
  res.json({
    delivery: {
      ...full,
      history: history.map((h) => ({ ...h.h, actor: h.actor })),
      issues,
      locationTrail: trail,
      accountability: (people as unknown as { rows: Record<string, string>[] }).rows[0],
    },
  });
});

adminDispatchRouter.post('/deliveries', assign, async (req, res) => {
  const a = authOf(req);
  const input = parse(
    z.object({
      groupId: z.number().int().positive().optional().nullable(),
      orderId: z.number().int().positive().optional().nullable(),
      truckId: z.number().int().positive(),
      driverId: z.number().int().positive().optional().nullable(),
      plannedDate: isoDate.optional().nullable(),
      departureTime: timeHHMM.optional().nullable(),
      acknowledgeWarnings: ack,
    }),
    req.body,
  );
  const result = await withTx((tx) => planDelivery(tx, a, input));
  res.status(201).json(result);
});

adminDispatchRouter.post('/deliveries/:id/driver', assign, async (req, res) => {
  const a = authOf(req);
  const { driverId } = parse(z.object({ driverId: z.number().int().positive() }), req.body);
  await withTx((tx) => assignDriver(tx, a, parse(idParam, req.params.id), driverId));
  res.json({ ok: true });
});

adminDispatchRouter.post('/deliveries/:id/truck', assign, async (req, res) => {
  const a = authOf(req);
  const { truckId, acknowledgeWarnings } = parse(z.object({ truckId: z.number().int().positive(), acknowledgeWarnings: ack }), req.body);
  await withTx((tx) => changeTruck(tx, a, parse(idParam, req.params.id), truckId, !!acknowledgeWarnings));
  res.json({ ok: true });
});

adminDispatchRouter.post('/deliveries/:id/replan', assign, async (req, res) => {
  const a = authOf(req);
  const { departureTime } = parse(z.object({ departureTime: timeHHMM.optional().nullable() }), req.body ?? {});
  const route = await withTx((tx) => replanRoute(tx, a, parse(idParam, req.params.id), departureTime));
  res.json({ ok: true, note: route.note });
});

adminDispatchRouter.post('/deliveries/:id/cancel', assign, async (req, res) => {
  const a = authOf(req);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
  await withTx((tx) => cancelDelivery(tx, a, parse(idParam, req.params.id), reason));
  res.json({ ok: true });
});

adminDispatchRouter.post('/deliveries/:id/stops/:stopId/remove', requirePermission('dispatch.override'), async (req, res) => {
  const a = authOf(req);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
  await withTx((tx) => removeStopInProgress(tx, a, parse(idParam, req.params.id), parse(idParam, req.params.stopId), reason));
  res.json({ ok: true });
});

adminDispatchRouter.post('/issues/:id/resolve', assign, async (req, res) => {
  const a = authOf(req);
  const { resolution } = parse(z.object({ resolution: z.string().trim().min(3).max(500) }), req.body);
  await withTx((tx) => resolveIssue(tx, a, parse(idParam, req.params.id), resolution));
  res.json({ ok: true });
});

adminDispatchRouter.get('/plannable-orders', view, async (_req, res) => {
  res.json({ orders: await loadUngroupedPlannableOrders(getDb()) });
});
