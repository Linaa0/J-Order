import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/client';
import { idParam, optionalText, paginationSchema, parse, phoneSchema } from '../../lib/validate';
import { authOf, withTx } from '../../http/util';
import { requireAnyPermission, requirePermission } from '../../http/auth';
import {
  addToTrip,
  cancelTrip,
  handOverTrip,
  listHandovers,
  listPlannedTrips,
  listUnplannedOrders,
  planTrip,
  recentDrivers,
  removeFromTrip,
  updateHandoverDriver,
} from '../../services/store';

/**
 * Trips: Sales plans which orders leave together; the storekeeper records
 * the driver and hands each trip over once every order in it is paid.
 */
export const adminStoreRouter = Router();

const canSee = requireAnyPermission('orders.accept', 'store.handover', 'orders.view');

/** Accepted orders not yet in a trip, plus the trips planned so far. */
adminStoreRouter.get('/planning', canSee, async (_req, res) => {
  const db = getDb();
  const [orders, trips] = await Promise.all([listUnplannedOrders(db), listPlannedTrips(db)]);
  res.json({ orders, trips });
});

/** Planned trips for the store, with recent drivers to pick from. */
adminStoreRouter.get('/trips', canSee, async (_req, res) => {
  const db = getDb();
  const [trips, drivers] = await Promise.all([listPlannedTrips(db), recentDrivers(db)]);
  res.json({ trips, drivers });
});

const orderIds = z.array(z.number().int().positive()).min(1, 'Choose at least one order').max(200);

adminStoreRouter.post('/trips', requirePermission('orders.accept'), async (req, res) => {
  const input = parse(z.object({ orderIds, notes: optionalText(500), sendBelowMinimum: z.boolean().optional() }), req.body);
  const r = await withTx((tx) => planTrip(tx, authOf(req), input));
  res.status(201).json(r);
});

adminStoreRouter.post('/trips/:id/orders', requirePermission('orders.accept'), async (req, res) => {
  const input = parse(z.object({ orderIds, sendBelowMinimum: z.boolean().optional() }), req.body);
  await withTx((tx) => addToTrip(tx, authOf(req), parse(idParam, req.params.id), input));
  res.json({ ok: true });
});

adminStoreRouter.delete('/trips/orders/:orderId', requirePermission('orders.accept'), async (req, res) => {
  await withTx((tx) => removeFromTrip(tx, authOf(req), parse(idParam, req.params.orderId)));
  res.json({ ok: true });
});

adminStoreRouter.delete('/trips/:id', requirePermission('orders.accept'), async (req, res) => {
  await withTx((tx) => cancelTrip(tx, authOf(req), parse(idParam, req.params.id)));
  res.json({ ok: true });
});

const driverSchema = z.object({
  driverName: z.string().trim().min(2, "Enter the driver's name").max(120),
  driverPhone: phoneSchema,
  vehiclePlate: optionalText(30),
  notes: optionalText(500),
});

adminStoreRouter.post('/trips/:id/handover', requirePermission('store.handover'), async (req, res) => {
  const input = parse(driverSchema, req.body);
  res.json(await withTx((tx) => handOverTrip(tx, authOf(req), parse(idParam, req.params.id), input)));
});

adminStoreRouter.get('/handovers', canSee, async (req, res) => {
  const p = parse(paginationSchema, req.query);
  res.json(await listHandovers(getDb(), p));
});

adminStoreRouter.put('/handovers/:id', requirePermission('store.handover'), async (req, res) => {
  const input = parse(driverSchema, req.body);
  await withTx((tx) => updateHandoverDriver(tx, authOf(req), parse(idParam, req.params.id), input));
  res.json({ ok: true });
});
