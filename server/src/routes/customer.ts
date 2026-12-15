import { Router } from 'express';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { isInRwanda } from '@jgo/shared';
import { getDb } from '../db/client';
import { customerAddresses, customers, orders, orderStatusHistory, paymentMethods, payments, users } from '../db/schema';
import { badRequest, notFound, unprocessable } from '../lib/errors';
import { decimalString, idParam, isoDate, optionalText, paginationSchema, parse, phoneSchema, timeHHMM } from '../lib/validate';
import { authOf, withTx } from '../http/util';
import { requireCustomer } from '../http/auth';
import { audit } from '../services/audit';
import { createOrder, customerCancel } from '../services/orders';
import { getOrderDetail, listOrders } from '../services/orderQueries';
import { submitCustomerPayment } from '../services/payments';
import { sendInvoicePdf } from '../services/invoice';
import { getSettings } from '../services/settings';

export const customerRouter = Router();
customerRouter.use(requireCustomer);

/* ------------------------------------------------------------- profile */

customerRouter.get('/profile', async (req, res) => {
  const a = authOf(req);
  const [c] = await getDb().select().from(customers).where(eq(customers.id, a.customerId!));
  res.json({ profile: { ...c, internalNotes: undefined, verifiedById: undefined } });
});

const profileSchema = z.object({
  displayName: z.string().trim().min(2).max(200),
  contactPerson: optionalText(160),
  phone: phoneSchema,
  tin: z.string().trim().transform((v) => v.replace(/\s/g, '')).refine((v) => v === '' || /^\d{9}$/.test(v), 'A Rwandan TIN has 9 digits').optional().nullable().transform((v) => v || null),
  purchaseCode: optionalText(50),
  /** Optional e-mail: lets phone-only customers add one (and sign in with it). Empty keeps the current one. */
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(160).optional().nullable().or(z.literal('')).transform((v) => v || null),
});

customerRouter.put('/profile', async (req, res) => {
  const a = authOf(req);
  const { email, ...input } = parse(profileSchema, req.body);
  await withTx(async (tx) => {
    const [before] = await tx.select().from(customers).where(eq(customers.id, a.customerId!));
    if (email && email !== before.email.toLowerCase()) {
      const [taken] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email} and ${users.id} <> ${a.user.id}`);
      if (taken) throw badRequest('An account with this email already exists.', undefined, 'DUPLICATE_EMAIL');
      await tx.update(users).set({ email, emailVerifiedAt: null }).where(eq(users.id, a.user.id));
      await tx.update(customers).set({ email }).where(eq(customers.id, a.customerId!));
    }
    if (input.phone !== before.phone) {
      const [taken] = await tx.select({ id: users.id }).from(users).where(sql`${users.phone} = ${input.phone} and ${users.id} <> ${a.user.id}`);
      if (taken) throw badRequest('An account with this phone number already exists.', undefined, 'DUPLICATE_PHONE');
    }
    if (before.customerType === 'BUSINESS' && !input.tin) throw badRequest('TIN is required for business accounts.');
    const identityChanged = before.tin !== input.tin || before.displayName !== input.displayName;
    await tx
      .update(customers)
      .set({
        ...input,
        updatedAt: new Date(),
        // Changing legal identity details requires staff to verify the account again.
        ...(identityChanged && before.verificationStatus === 'VERIFIED' ? { verificationStatus: 'UNVERIFIED' as const, verifiedAt: null, verifiedById: null } : {}),
      })
      .where(eq(customers.id, a.customerId!));
    await tx.update(users).set({ phone: input.phone, updatedAt: new Date() }).where(eq(users.id, a.user.id));
    await audit(tx, a, {
      action: 'customer.profile_update',
      entityType: 'customer',
      entityId: a.customerId,
      summary: `Customer updated profile${identityChanged ? ' (identity details changed — re-verification required)' : ''}`,
      changes: { before: { displayName: before.displayName, phone: before.phone, tin: before.tin, purchaseCode: before.purchaseCode }, after: input },
    });
  });
  res.json({ ok: true });
});

/* ----------------------------------------------------------- addresses */

const addressSchema = z.object({
  label: z.string().trim().min(1).max(60),
  addressLine: z.string().trim().min(3).max(300),
  district: optionalText(80),
  sector: optionalText(80),
  landmark: optionalText(300),
  contactPhone: phoneSchema.optional().nullable(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  isDefault: z.boolean().optional(),
});

customerRouter.get('/addresses', async (req, res) => {
  const a = authOf(req);
  const rows = await getDb()
    .select()
    .from(customerAddresses)
    .where(and(eq(customerAddresses.customerId, a.customerId!), isNull(customerAddresses.archivedAt)))
    .orderBy(desc(customerAddresses.isDefault), desc(customerAddresses.id));
  res.json({ addresses: rows });
});

async function saveAddress(customerId: number, input: z.infer<typeof addressSchema>, id?: number) {
  if (!isInRwanda({ lat: input.latitude, lng: input.longitude })) throw badRequest('The pinned location must be inside Rwanda.');
  return withTx(async (tx) => {
    if (input.isDefault) await tx.update(customerAddresses).set({ isDefault: false }).where(eq(customerAddresses.customerId, customerId));
    const values = {
      label: input.label,
      addressLine: input.addressLine,
      district: input.district,
      sector: input.sector,
      landmark: input.landmark,
      contactPhone: input.contactPhone ?? null,
      latitude: input.latitude.toFixed(6),
      longitude: input.longitude.toFixed(6),
      isDefault: !!input.isDefault,
    };
    if (id) {
      const [row] = await tx
        .update(customerAddresses)
        .set(values)
        .where(and(eq(customerAddresses.id, id), eq(customerAddresses.customerId, customerId), isNull(customerAddresses.archivedAt)))
        .returning();
      if (!row) throw notFound('Address');
      return row;
    }
    const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(customerAddresses).where(and(eq(customerAddresses.customerId, customerId), isNull(customerAddresses.archivedAt)));
    const [row] = await tx.insert(customerAddresses).values({ ...values, customerId, isDefault: values.isDefault || Number(count.n) === 0 }).returning();
    return row;
  });
}

customerRouter.post('/addresses', async (req, res) => {
  const a = authOf(req);
  res.status(201).json({ address: await saveAddress(a.customerId!, parse(addressSchema, req.body)) });
});

customerRouter.put('/addresses/:id', async (req, res) => {
  const a = authOf(req);
  res.json({ address: await saveAddress(a.customerId!, parse(addressSchema, req.body), parse(idParam, req.params.id)) });
});

customerRouter.delete('/addresses/:id', async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  // Archived, not deleted — past orders keep their own address snapshot.
  const [row] = await getDb()
    .update(customerAddresses)
    .set({ archivedAt: new Date(), isDefault: false })
    .where(and(eq(customerAddresses.id, id), eq(customerAddresses.customerId, a.customerId!)))
    .returning();
  if (!row) throw notFound('Address');
  res.json({ ok: true });
});

/* -------------------------------------------------------------- orders */

const orderSchema = z.object({
  items: z.array(z.object({ productId: z.number().int().positive(), quantity: z.number().int().positive() })).min(1, 'Add at least one product'),
  addressId: z.number().int().positive().optional().nullable(),
  newAddress: addressSchema.extend({ save: z.boolean().optional() }).optional().nullable(),
  deliveryInstructions: optionalText(500),
  preferredDate: isoDate.optional().nullable(),
  preferredWindowStart: timeHHMM.optional().nullable(),
  preferredWindowEnd: timeHHMM.optional().nullable(),
  paymentMethodId: z.number().int().positive(),
  idempotencyKey: z.string().min(8).max(80).optional().nullable(),
});

customerRouter.post('/orders', async (req, res) => {
  const a = authOf(req);
  const input = parse(orderSchema, req.body);
  const result = await withTx((tx) => createOrder(tx, a, a.customerId!, input));
  res.status(result.duplicate ? 200 : 201).json({ order: result.order, duplicate: result.duplicate });
});

customerRouter.get('/orders', async (req, res) => {
  const a = authOf(req);
  const p = parse(paginationSchema, req.query);
  const status = typeof req.query.status === 'string' && req.query.status ? req.query.status.split(',') : undefined;
  const data = await listOrders(getDb(), { ...p, customerId: a.customerId!, status }, a);
  // Strip staff-only fields
  res.json({
    ...data,
    rows: data.rows.map((r) => ({
      id: r.id,
      orderNumber: r.orderNumber,
      status: r.status,
      paymentStatus: r.paymentStatus,
      total: r.total,
      amountPaid: r.amountPaid,
      outstanding: r.outstanding,
      totalQuantity: r.totalQuantity,
      totalWeightKg: r.totalWeightKg,
      createdAt: r.createdAt,
      preferredDate: r.preferredDate,
      preferredWindowStart: r.preferredWindowStart,
      preferredWindowEnd: r.preferredWindowEnd,
      deliveryAddressLine: r.deliveryAddressLine,
      paymentMethod: r.paymentMethod,
      items: r.items,
      delivery: r.delivery ? { status: r.delivery.status, plannedDate: r.delivery.plannedDate, plannedArrival: r.delivery.plannedArrival, stopStatus: r.delivery.stopStatus } : null,
    })),
  });
});

customerRouter.get('/orders/:id', async (req, res) => {
  const a = authOf(req);
  res.json({ order: await getOrderDetail(getDb(), parse(idParam, req.params.id), a, true) });
});

customerRouter.post('/orders/:id/cancel', async (req, res) => {
  const a = authOf(req);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
  await withTx((tx) => customerCancel(tx, a, parse(idParam, req.params.id), reason));
  res.json({ ok: true });
});

customerRouter.post('/orders/:id/payments', async (req, res) => {
  const a = authOf(req);
  const input = parse(
    z.object({
      amount: decimalString({ min: 0.01 }),
      providerReference: optionalText(100),
      payerPhone: optionalText(30),
      notes: optionalText(500),
      idempotencyKey: z.string().min(8).max(80).optional().nullable(),
    }),
    req.body,
  );
  const payment = await withTx((tx) => submitCustomerPayment(tx, a, { ...input, orderId: parse(idParam, req.params.id) }));
  res.status(201).json({ payment });
});

/**
 * The customer sent this order to the company on WhatsApp (click-to-chat).
 * Recorded once in the order history so the customer and staff both see it.
 */
customerRouter.post('/orders/:id/whatsapp', async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  await withTx(async (tx) => {
    const [o] = await tx.select().from(orders).where(and(eq(orders.id, id), eq(orders.customerId, a.customerId!)));
    if (!o) throw notFound('Order');
    if (o.whatsappSentAt) return;
    await tx.update(orders).set({ whatsappSentAt: new Date(), updatedAt: new Date() }).where(eq(orders.id, id));
    await tx.insert(orderStatusHistory).values({ orderId: id, field: 'WHATSAPP', fromValue: null, toValue: 'SENT', actorId: a.user.id });
    await audit(tx, a, { action: 'order.whatsapp_sent', entityType: 'order', entityId: id, summary: `Order ${o.orderNumber} sent to the company on WhatsApp` });
  });
  res.json({ ok: true });
});

/** The customer confirms they received a delivered order (shown to staff in the history). */
customerRouter.post('/orders/:id/confirm-delivery', async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  await withTx(async (tx) => {
    const [o] = await tx.select().from(orders).where(and(eq(orders.id, id), eq(orders.customerId, a.customerId!)));
    if (!o) throw notFound('Order');
    if (o.status !== 'DELIVERED') throw unprocessable('You can confirm receipt once the order has been delivered.', 'NOT_DELIVERED');
    if (o.customerConfirmedDeliveryAt) return;
    await tx.update(orders).set({ customerConfirmedDeliveryAt: new Date(), updatedAt: new Date() }).where(eq(orders.id, id));
    await tx.insert(orderStatusHistory).values({ orderId: id, field: 'CUSTOMER', fromValue: null, toValue: 'CONFIRMED_DELIVERY', actorId: a.user.id });
    await audit(tx, a, { action: 'order.customer_confirmed', entityType: 'order', entityId: id, summary: `Customer confirmed receipt of order ${o.orderNumber}` });
  });
  res.json({ ok: true });
});

customerRouter.get('/orders/:id/invoice', async (req, res) => {
  const a = authOf(req);
  const order = await getOrderDetail(getDb(), parse(idParam, req.params.id), a, true);
  sendInvoicePdf(res, order, await getSettings());
});

/* ----------------------------------------------------------- dashboard */

customerRouter.get('/dashboard', async (req, res) => {
  const a = authOf(req);
  const db = getDb();
  const [c] = await db.select().from(customers).where(eq(customers.id, a.customerId!));
  const recent = await listOrders(db, { customerId: a.customerId!, page: 1, pageSize: 5 }, a);
  const active = recent.rows.find((r) => !['DELIVERED', 'CANCELLED', 'REJECTED'].includes(r.status)) ?? null;
  const [stats] = await db
    .select({
      orders: sql<number>`count(*)::int`,
      outstanding: sql<string>`coalesce(sum(${orders.total} - ${orders.amountPaid}) filter (where ${orders.status} not in ('CANCELLED','REJECTED')), 0)`,
      delivered: sql<number>`count(*) filter (where ${orders.status} = 'DELIVERED')::int`,
    })
    .from(orders)
    .where(eq(orders.customerId, a.customerId!));
  const pays = await db
    .select({ id: payments.id, reference: payments.reference, amount: payments.amount, status: payments.status, paidAt: payments.paidAt, method: paymentMethods.name, orderNumber: orders.orderNumber, orderId: orders.id })
    .from(payments)
    .innerJoin(paymentMethods, eq(paymentMethods.id, payments.methodId))
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(eq(payments.customerId, a.customerId!))
    .orderBy(desc(payments.id))
    .limit(5);
  const addresses = await db
    .select()
    .from(customerAddresses)
    .where(and(eq(customerAddresses.customerId, a.customerId!), isNull(customerAddresses.archivedAt)))
    .orderBy(desc(customerAddresses.isDefault))
    .limit(4);
  res.json({
    customer: { displayName: c.displayName, customerType: c.customerType, verificationStatus: c.verificationStatus },
    stats: { orders: Number(stats.orders), delivered: Number(stats.delivered), outstanding: Number(stats.outstanding).toFixed(2) },
    activeOrder: active,
    recentOrders: recent.rows,
    payments: pays,
    addresses,
  });
});

