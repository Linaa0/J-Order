import { Router } from 'express';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DRIVER_STATUSES, TRUCK_MAINTENANCE_STATUSES, TRUCK_OPERATIONAL_STATUSES } from '@jgo/shared';
import { getDb } from '../../db/client';
import { deliveries, drivers, roles, truckMaintenance, trucks, users } from '../../db/schema';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { hashPassword, isStrongPassword, PASSWORD_RULES } from '../../lib/crypto';
import { decimalString, idParam, isoDate, optionalText, parse, phoneSchema } from '../../lib/validate';
import { authOf, withTx } from '../../http/util';
import { requireAnyPermission, requirePermission } from '../../http/auth';
import { audit } from '../../services/audit';
import { setTruckStatus } from '../../services/dispatch';
import { notifyStaff } from '../../services/notifications';
import { getSettings } from '../../services/settings';

export const adminFleetRouter = Router();

/* ---------------------------------------------------------------- trucks */

adminFleetRouter.get('/trucks', requireAnyPermission('fleet.view', 'dispatch.view'), async (_req, res) => {
  const rows = await getDb()
    .select({
      t: trucks,
      defaultDriver: users.fullName,
      trips: sql<number>`(select count(*)::int from deliveries d where d.truck_id = ${trucks.id} and d.status in ('COMPLETED','PARTIALLY_COMPLETED'))`,
      avgUtil: sql<string>`(select avg(d.total_weight_kg / ${trucks.capacityKg} * 100) from deliveries d where d.truck_id = ${trucks.id} and d.status in ('COMPLETED','PARTIALLY_COMPLETED'))`,
      openTrip: sql<string>`(select d.reference from deliveries d where d.truck_id = ${trucks.id} and d.status in ('AWAITING_DRIVER','SCHEDULED','IN_PROGRESS') limit 1)`,
      openTripStatus: sql<string>`(select d.status from deliveries d where d.truck_id = ${trucks.id} and d.status in ('AWAITING_DRIVER','SCHEDULED','IN_PROGRESS') limit 1)`,
    })
    .from(trucks)
    .leftJoin(drivers, eq(drivers.id, trucks.defaultDriverId))
    .leftJoin(users, eq(users.id, drivers.userId))
    .orderBy(asc(trucks.capacityKg), asc(trucks.code));
  res.json({
    trucks: rows.map((r) => ({
      ...r.t,
      defaultDriverName: r.defaultDriver,
      completedTrips: Number(r.trips),
      avgUtilizationPercent: r.avgUtil === null ? null : Math.round(Number(r.avgUtil) * 10) / 10,
      openTrip: r.openTrip,
      openTripStatus: r.openTripStatus,
      available: r.t.operationalStatus === 'ACTIVE' && r.t.maintenanceStatus !== 'IN_MAINTENANCE' && !r.openTrip,
    })),
  });
});

const truckSchema = z.object({
  code: z.string().trim().min(2).max(20).toUpperCase(),
  registrationNumber: z.string().trim().min(3).max(20).toUpperCase(),
  capacityKg: z.number().int().positive(),
  make: optionalText(60),
  model: optionalText(60),
  year: z.number().int().min(1980).max(2100).optional().nullable(),
  branchId: z.number().int().positive().optional().nullable(),
  defaultDriverId: z.number().int().positive().optional().nullable(),
  notes: optionalText(1000),
});

async function assertCapacityClass(capacityKg: number) {
  const s = await getSettings();
  if (!s.truckCapacities.some((c) => c.capacityKg === capacityKg)) {
    throw badRequest(`Capacity must be one of the configured truck categories: ${s.truckCapacities.map((c) => c.label).join(', ')}.`);
  }
}

adminFleetRouter.post('/trucks', requirePermission('fleet.manage'), async (req, res) => {
  const a = authOf(req);
  const input = parse(truckSchema, req.body);
  await assertCapacityClass(input.capacityKg);
  const truck = await withTx(async (tx) => {
    const [t] = await tx.insert(trucks).values(input).returning();
    await audit(tx, a, { action: 'truck.create', entityType: 'truck', entityId: t.id, summary: `Registered truck ${t.code} (${t.registrationNumber}, ${t.capacityKg} kg)` });
    return t;
  });
  res.status(201).json({ truck });
});

adminFleetRouter.put('/trucks/:id', requirePermission('fleet.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const input = parse(truckSchema, req.body);
  await assertCapacityClass(input.capacityKg);
  await withTx(async (tx) => {
    const [before] = await tx.select().from(trucks).where(eq(trucks.id, id)).for('update');
    if (!before) throw notFound('Truck');
    if (before.capacityKg !== input.capacityKg) {
      const [open] = await tx.select({ ref: deliveries.reference }).from(deliveries).where(and(eq(deliveries.truckId, id), inArray(deliveries.status, ['AWAITING_DRIVER', 'SCHEDULED', 'IN_PROGRESS'])));
      if (open) throw conflict(`Capacity cannot change while the truck is booked on ${open.ref}.`);
    }
    await tx.update(trucks).set({ ...input, updatedAt: new Date() }).where(eq(trucks.id, id));
    await audit(tx, a, { action: 'truck.update', entityType: 'truck', entityId: id, summary: `Updated truck ${input.code}`, changes: { before, after: input } });
  });
  res.json({ ok: true });
});

adminFleetRouter.post('/trucks/:id/status', requirePermission('fleet.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const input = parse(z.object({ operationalStatus: z.enum(TRUCK_OPERATIONAL_STATUSES).optional(), maintenanceStatus: z.enum(TRUCK_MAINTENANCE_STATUSES).optional(), reason: optionalText(300) }), req.body);
  await withTx(async (tx) => {
    const { truck, goingUnavailable } = await setTruckStatus(tx, a, id, input);
    await tx.update(trucks).set({ ...(input.operationalStatus ? { operationalStatus: input.operationalStatus } : {}), ...(input.maintenanceStatus ? { maintenanceStatus: input.maintenanceStatus } : {}), updatedAt: new Date() }).where(eq(trucks.id, id));
    await audit(tx, a, { action: 'truck.status', entityType: 'truck', entityId: id, summary: `Truck ${truck.code} status: ${[input.operationalStatus, input.maintenanceStatus].filter(Boolean).join(', ')}${input.reason ? ` — ${input.reason}` : ''}` });
    if (goingUnavailable) await notifyStaff(tx, 'dispatch.view', 'STAFF_TRUCK_UNAVAILABLE', { truck: truck.code, status: (input.maintenanceStatus ?? input.operationalStatus ?? '').toLowerCase().replace('_', ' ') }, '/admin/fleet');
  });
  res.json({ ok: true });
});

adminFleetRouter.get('/trucks/:id', requireAnyPermission('fleet.view', 'dispatch.view'), async (req, res) => {
  const id = parse(idParam, req.params.id);
  const db = getDb();
  const [t] = await db.select().from(trucks).where(eq(trucks.id, id));
  if (!t) throw notFound('Truck');
  const maintenance = await db.select({ m: truckMaintenance, by: users.fullName }).from(truckMaintenance).leftJoin(users, eq(users.id, truckMaintenance.recordedById)).where(eq(truckMaintenance.truckId, id)).orderBy(desc(truckMaintenance.startDate));
  const history = await db
    .select({ d: deliveries, driver: users.fullName })
    .from(deliveries)
    .leftJoin(drivers, eq(drivers.id, deliveries.driverId))
    .leftJoin(users, eq(users.id, drivers.userId))
    .where(eq(deliveries.truckId, id))
    .orderBy(desc(deliveries.plannedDate), desc(deliveries.id))
    .limit(100);
  res.json({
    truck: t,
    maintenance: maintenance.map((m) => ({ ...m.m, recordedBy: m.by })),
    deliveries: history.map((h) => ({
      id: h.d.id,
      reference: h.d.reference,
      status: h.d.status,
      plannedDate: h.d.plannedDate,
      totalWeightKg: h.d.totalWeightKg,
      utilizationPercent: Math.round((Number(h.d.totalWeightKg) / t.capacityKg) * 1000) / 10,
      routeDistanceKm: h.d.routeDistanceKm,
      driver: h.driver,
      completedAt: h.d.completedAt,
    })),
  });
});

adminFleetRouter.post('/trucks/:id/maintenance', requirePermission('fleet.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const input = parse(
    z.object({
      maintenanceType: z.string().trim().min(2).max(60),
      description: optionalText(1000),
      startDate: isoDate,
      endDate: isoDate.optional().nullable(),
      cost: decimalString().optional().nullable(),
      status: z.enum(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED']),
    }),
    req.body,
  );
  await withTx(async (tx) => {
    const [t] = await tx.select().from(trucks).where(eq(trucks.id, id));
    if (!t) throw notFound('Truck');
    if (input.status === 'IN_PROGRESS') {
      const { goingUnavailable } = await setTruckStatus(tx, a, id, { maintenanceStatus: 'IN_MAINTENANCE' });
      await tx.update(trucks).set({ maintenanceStatus: 'IN_MAINTENANCE', updatedAt: new Date() }).where(eq(trucks.id, id));
      if (goingUnavailable) await notifyStaff(tx, 'dispatch.view', 'STAFF_TRUCK_UNAVAILABLE', { truck: t.code, status: 'in maintenance' }, '/admin/fleet');
    }
    await tx.insert(truckMaintenance).values({ ...input, truckId: id, cost: input.cost ?? null, recordedById: a.user.id });
    await audit(tx, a, { action: 'truck.maintenance', entityType: 'truck', entityId: id, summary: `${t.code}: ${input.maintenanceType} (${input.status.toLowerCase()})` });
  });
  res.status(201).json({ ok: true });
});

adminFleetRouter.post('/maintenance/:id/complete', requirePermission('fleet.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const { endDate, cost } = parse(z.object({ endDate: isoDate, cost: decimalString().optional().nullable() }), req.body);
  await withTx(async (tx) => {
    const [m] = await tx.select().from(truckMaintenance).where(eq(truckMaintenance.id, id));
    if (!m) throw notFound('Maintenance record');
    await tx.update(truckMaintenance).set({ status: 'COMPLETED', endDate, cost: cost ?? m.cost }).where(eq(truckMaintenance.id, id));
    const [still] = await tx.select({ id: truckMaintenance.id }).from(truckMaintenance).where(and(eq(truckMaintenance.truckId, m.truckId), eq(truckMaintenance.status, 'IN_PROGRESS')));
    if (!still) await tx.update(trucks).set({ maintenanceStatus: 'OK', updatedAt: new Date() }).where(eq(trucks.id, m.truckId));
    await audit(tx, a, { action: 'truck.maintenance_complete', entityType: 'truck', entityId: m.truckId, summary: `Maintenance "${m.maintenanceType}" completed` });
  });
  res.json({ ok: true });
});

/* --------------------------------------------------------------- drivers */

adminFleetRouter.get('/drivers', requireAnyPermission('drivers.view', 'dispatch.view'), async (_req, res) => {
  const rows = await getDb()
    .select({
      d: drivers,
      name: users.fullName,
      email: users.email,
      userStatus: users.status,
      truckCode: trucks.code,
      completed: sql<number>`(select count(*)::int from delivery_stops s join deliveries dd on dd.id = s.delivery_id where dd.driver_id = ${drivers.id} and s.status = 'DELIVERED')`,
      failed: sql<number>`(select count(*)::int from delivery_stops s join deliveries dd on dd.id = s.delivery_id where dd.driver_id = ${drivers.id} and s.status = 'FAILED')`,
      trips: sql<number>`(select count(*)::int from deliveries dd where dd.driver_id = ${drivers.id} and dd.status in ('COMPLETED','PARTIALLY_COMPLETED'))`,
      activeTrip: sql<string>`(select dd.reference from deliveries dd where dd.driver_id = ${drivers.id} and dd.status in ('AWAITING_DRIVER','SCHEDULED','IN_PROGRESS') limit 1)`,
      activeTripId: sql<number>`(select dd.id from deliveries dd where dd.driver_id = ${drivers.id} and dd.status in ('AWAITING_DRIVER','SCHEDULED','IN_PROGRESS') limit 1)`,
    })
    .from(drivers)
    .innerJoin(users, eq(users.id, drivers.userId))
    .leftJoin(trucks, eq(trucks.id, drivers.defaultTruckId))
    .orderBy(asc(users.fullName));
  res.json({
    drivers: rows.map((r) => {
      const completed = Number(r.completed);
      const failed = Number(r.failed);
      return {
        ...r.d,
        name: r.name,
        email: r.email,
        accountStatus: r.userStatus,
        defaultTruckCode: r.truckCode,
        stats: { trips: Number(r.trips), delivered: completed, failed, successRate: completed + failed ? Math.round((completed / (completed + failed)) * 1000) / 10 : null },
        activeTrip: r.activeTrip ? { id: Number(r.activeTripId), reference: r.activeTrip } : null,
      };
    }),
  });
});

const driverSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().toLowerCase().email(),
  phone: phoneSchema,
  licenseNumber: z.string().trim().min(3).max(40).toUpperCase(),
  licenseExpiry: isoDate.optional().nullable(),
  defaultTruckId: z.number().int().positive().optional().nullable(),
  status: z.enum(DRIVER_STATUSES).default('AVAILABLE'),
  notes: optionalText(1000),
  password: z.string().optional(),
});

adminFleetRouter.post('/drivers', requirePermission('drivers.manage'), async (req, res) => {
  const a = authOf(req);
  const input = parse(driverSchema, req.body);
  if (!input.password || !isStrongPassword(input.password)) throw badRequest(`Set an initial password. ${PASSWORD_RULES}`);
  const hash = await hashPassword(input.password);
  const driver = await withTx(async (tx) => {
    const [role] = await tx.select().from(roles).where(eq(roles.code, 'DRIVER'));
    const [u] = await tx.insert(users).values({ email: input.email, phone: input.phone, fullName: input.fullName, passwordHash: hash, roleId: role.id, mustChangePassword: true }).returning();
    const [d] = await tx
      .insert(drivers)
      .values({ userId: u.id, licenseNumber: input.licenseNumber, licenseExpiry: input.licenseExpiry ?? null, phone: input.phone, status: input.status, defaultTruckId: input.defaultTruckId ?? null, notes: input.notes })
      .returning();
    await audit(tx, a, { action: 'driver.create', entityType: 'driver', entityId: d.id, summary: `Driver ${input.fullName} added (licence ${input.licenseNumber})` });
    return d;
  });
  res.status(201).json({ driver });
});

adminFleetRouter.put('/drivers/:id', requirePermission('drivers.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const input = parse(driverSchema.omit({ password: true }), req.body);
  await withTx(async (tx) => {
    const [d] = await tx.select().from(drivers).where(eq(drivers.id, id));
    if (!d) throw notFound('Driver');
    if (input.status !== 'AVAILABLE' && d.status === 'AVAILABLE') {
      const [open] = await tx.select({ ref: deliveries.reference }).from(deliveries).where(and(eq(deliveries.driverId, id), inArray(deliveries.status, ['SCHEDULED', 'IN_PROGRESS'])));
      if (open) throw conflict(`Driver is assigned to ${open.ref}. Reassign that trip first.`);
    }
    await tx.update(users).set({ fullName: input.fullName, email: input.email, phone: input.phone, updatedAt: new Date() }).where(eq(users.id, d.userId));
    await tx
      .update(drivers)
      .set({ licenseNumber: input.licenseNumber, licenseExpiry: input.licenseExpiry ?? null, phone: input.phone, status: input.status, defaultTruckId: input.defaultTruckId ?? null, notes: input.notes, updatedAt: new Date() })
      .where(eq(drivers.id, id));
    await audit(tx, a, { action: 'driver.update', entityType: 'driver', entityId: id, summary: `Driver ${input.fullName} updated (status ${input.status.toLowerCase().replace('_', ' ')})` });
  });
  res.json({ ok: true });
});

adminFleetRouter.get('/drivers/:id', requireAnyPermission('drivers.view', 'dispatch.view'), async (req, res) => {
  const id = parse(idParam, req.params.id);
  const db = getDb();
  const [d] = await db.select({ d: drivers, name: users.fullName, email: users.email }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, id));
  if (!d) throw notFound('Driver');
  const history = await db
    .select({
      d: deliveries,
      truck: trucks.registrationNumber,
      delivered: sql<number>`(select count(*)::int from delivery_stops s where s.delivery_id = ${deliveries.id} and s.status = 'DELIVERED')`,
      failed: sql<number>`(select count(*)::int from delivery_stops s where s.delivery_id = ${deliveries.id} and s.status = 'FAILED')`,
    })
    .from(deliveries)
    .innerJoin(trucks, eq(trucks.id, deliveries.truckId))
    .where(eq(deliveries.driverId, id))
    .orderBy(desc(deliveries.plannedDate), desc(deliveries.id))
    .limit(100);
  res.json({
    driver: { ...d.d, name: d.name, email: d.email },
    deliveries: history.map((h) => ({ id: h.d.id, reference: h.d.reference, status: h.d.status, plannedDate: h.d.plannedDate, truck: h.truck, delivered: Number(h.delivered), failed: Number(h.failed), distanceKm: h.d.routeDistanceKm, startedAt: h.d.startedAt, completedAt: h.d.completedAt })),
  });
});
