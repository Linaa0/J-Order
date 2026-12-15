import { Router } from 'express';
import { z } from 'zod';
import { FAILURE_REASONS, ISSUE_CATEGORIES } from '@jgo/shared';
import { getDb } from '../db/client';
import { decimalString, idParam, optionalText, parse } from '../lib/validate';
import { authOf, withTx } from '../http/util';
import { requireDriver } from '../http/auth';
import { arriveAtStop, completeStop, getDriverTrip, listDriverTrips, recordLocation, reportIssue, startTrip } from '../services/driver';

export const driverRouter = Router();
driverRouter.use(requireDriver);

const coords = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).partial();

driverRouter.get('/trips', async (req, res) => {
  const a = authOf(req);
  res.json({ trips: await listDriverTrips(getDb(), a.driverId!) });
});

driverRouter.get('/trips/:id', async (req, res) => {
  res.json({ trip: await getDriverTrip(getDb(), authOf(req), parse(idParam, req.params.id)) });
});

driverRouter.post('/trips/:id/start', async (req, res) => {
  const a = authOf(req);
  const c = parse(coords, req.body ?? {});
  await withTx((tx) =>
    startTrip(tx, a, parse(idParam, req.params.id), c.latitude != null && c.longitude != null ? { lat: c.latitude, lng: c.longitude } : null),
  );
  res.json({ ok: true });
});

driverRouter.post('/trips/:id/stops/:stopId/arrive', async (req, res) => {
  const a = authOf(req);
  await withTx((tx) => arriveAtStop(tx, a, parse(idParam, req.params.id), parse(idParam, req.params.stopId)));
  res.json({ ok: true });
});

const completeSchema = z.object({
  outcome: z.enum(['DELIVERED', 'FAILED']),
  recipientName: optionalText(160),
  customerConfirmed: z.boolean().optional(),
  signatureDataUrl: z.string().max(1_500_000).optional().nullable(),
  photoDataUrl: z.string().max(4_000_000).optional().nullable(),
  notes: optionalText(1000),
  cashCollected: decimalString().optional().nullable(),
  failureReason: z.enum(FAILURE_REASONS).optional().nullable(),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  deviceRecordedAt: z.string().datetime({ offset: true }).optional().nullable(),
  clientMutationId: z.string().min(8).max(80).optional().nullable(),
});

driverRouter.post('/trips/:id/stops/:stopId/complete', async (req, res) => {
  const a = authOf(req);
  const input = parse(completeSchema, req.body);
  const r = await withTx((tx) => completeStop(tx, a, parse(idParam, req.params.id), parse(idParam, req.params.stopId), input));
  res.json({ ok: true, duplicate: r.duplicate });
});

driverRouter.post('/trips/:id/issues', async (req, res) => {
  const a = authOf(req);
  const input = parse(
    z.object({ category: z.enum(ISSUE_CATEGORIES), description: z.string().trim().min(3).max(1000), clientMutationId: z.string().min(8).max(80).optional().nullable() }),
    req.body,
  );
  const issue = await withTx((tx) => reportIssue(tx, a, parse(idParam, req.params.id), input));
  res.status(201).json({ issue });
});

driverRouter.post('/location', async (req, res) => {
  const a = authOf(req);
  const input = parse(
    z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracyM: z.number().min(0).max(100000).optional().nullable(), recordedAt: z.string().datetime({ offset: true }).optional().nullable() }),
    req.body,
  );
  await withTx((tx) => recordLocation(tx, a, input));
  res.json({ ok: true });
});
