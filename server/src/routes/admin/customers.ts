import { Router } from 'express';
import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../../db/client';
import { CUSTOMER_TYPES, isInRwanda } from '@jgo/shared';
import { customerAddresses, customers, roles, users } from '../../db/schema';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { hashPassword, randomToken } from '../../lib/crypto';
import { idParam, optionalText, paginationSchema, parse, phoneSchema } from '../../lib/validate';
import { authOf, withTx } from '../../http/util';
import { requireAnyPermission, requirePermission } from '../../http/auth';
import { audit } from '../../services/audit';
import { listOrders, maskSensitive } from '../../services/orderQueries';
import { sendExport } from '../../services/exporter';
import { getSettings } from '../../services/settings';

export const adminCustomersRouter = Router();

async function queryCustomers(q: string | undefined, verification: string | undefined, page: number, pageSize: number) {
  const conds = [];
  if (q?.trim()) {
    const like = `%${q.trim()}%`;
    conds.push(or(ilike(customers.displayName, like), ilike(customers.tin, like), ilike(customers.purchaseCode, like), ilike(customers.phone, like), ilike(customers.email, like)));
  }
  if (verification === 'VERIFIED' || verification === 'UNVERIFIED') conds.push(eq(customers.verificationStatus, verification));
  const where = conds.length ? and(...conds) : undefined;
  const [{ n }] = await getDb().select({ n: sql<number>`count(*)::int` }).from(customers).where(where);
  const rows = await getDb()
    .select({
      c: customers,
      status: users.status,
      orders: sql<number>`(select count(*)::int from orders o where o.customer_id = ${customers.id})`,
      value: sql<string>`(select coalesce(sum(o.total),0) from orders o where o.customer_id = ${customers.id} and o.status not in ('CANCELLED','REJECTED'))`,
      outstanding: sql<string>`(select coalesce(sum(o.total - o.amount_paid),0) from orders o where o.customer_id = ${customers.id} and o.status not in ('CANCELLED','REJECTED'))`,
      lastOrder: sql<string>`(select max(o.created_at) from orders o where o.customer_id = ${customers.id})`,
    })
    .from(customers)
    .innerJoin(users, eq(users.id, customers.userId))
    .where(where)
    .orderBy(desc(customers.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { total: Number(n), rows };
}

adminCustomersRouter.get('/', requirePermission('customers.view'), async (req, res) => {
  const a = authOf(req);
  const p = parse(paginationSchema, req.query);
  const { total, rows } = await queryCustomers(req.query.q as string | undefined, req.query.verification as string | undefined, p.page, p.pageSize);
  res.json({
    total,
    page: p.page,
    pageSize: p.pageSize,
    rows: rows.map((r) => ({
      id: r.c.id,
      displayName: r.c.displayName,
      customerType: r.c.customerType,
      contactPerson: r.c.contactPerson,
      phone: r.c.phone,
      email: a.permissions.has('customers.view_sensitive') ? r.c.email : null,
      tin: maskSensitive(r.c.tin, a),
      purchaseCode: maskSensitive(r.c.purchaseCode, a),
      verificationStatus: r.c.verificationStatus,
      accountStatus: r.status,
      orders: Number(r.orders),
      value: a.permissions.has('payments.view') ? Number(r.value).toFixed(2) : null,
      outstanding: a.permissions.has('payments.view') ? Number(r.outstanding).toFixed(2) : null,
      lastOrder: r.lastOrder,
      createdAt: r.c.createdAt,
    })),
  });
});

adminCustomersRouter.get('/export', requirePermission('customers.view', 'reports.export'), async (req, res) => {
  const a = authOf(req);
  const { rows } = await queryCustomers(req.query.q as string | undefined, req.query.verification as string | undefined, 1, 10000);
  const s = await getSettings();
  await audit(getDb(), a, { action: 'customers.export', entityType: 'report', summary: `Exported ${rows.length} customers` });
  await sendExport(res, req.query.format === 'pdf' ? 'pdf' : 'xlsx', {
    company: s.company.name,
    title: 'Customers',
    filename: `customers-${new Date().toISOString().slice(0, 10)}`,
    columns: [
      { header: 'Customer', key: 'name', width: 24 },
      { header: 'Type', key: 'type', width: 10 },
      { header: 'Phone', key: 'phone', width: 14 },
      { header: 'TIN', key: 'tin', width: 11 },
      { header: 'Purchase code', key: 'purchaseCode', width: 12 },
      { header: 'Verified', key: 'verification', width: 10 },
      { header: 'Orders', key: 'orders', width: 7, type: 'number' },
      { header: 'Order value', key: 'value', width: 12, type: 'money' },
      { header: 'Outstanding', key: 'outstanding', width: 12, type: 'money' },
      { header: 'Last order', key: 'lastOrder', width: 14, type: 'date' },
    ],
    rows: rows.map((r) => ({
      name: r.c.displayName,
      type: r.c.customerType,
      phone: r.c.phone,
      tin: maskSensitive(r.c.tin, a),
      purchaseCode: maskSensitive(r.c.purchaseCode, a),
      verification: r.c.verificationStatus,
      orders: Number(r.orders),
      value: a.permissions.has('payments.view') ? Number(r.value) : null,
      outstanding: a.permissions.has('payments.view') ? Number(r.outstanding) : null,
      lastOrder: r.lastOrder,
    })),
  });
});

adminCustomersRouter.get('/:id', requirePermission('customers.view'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const [row] = await getDb().select({ c: customers, u: users }).from(customers).innerJoin(users, eq(users.id, customers.userId)).where(eq(customers.id, id));
  if (!row) throw notFound('Customer');
  const addresses = await getDb().select().from(customerAddresses).where(and(eq(customerAddresses.customerId, id), isNull(customerAddresses.archivedAt)));
  const orders = await listOrders(getDb(), { customerId: id, page: 1, pageSize: 20 }, a);
  let verifiedBy = null;
  if (row.c.verifiedById) [verifiedBy] = await getDb().select({ name: users.fullName }).from(users).where(eq(users.id, row.c.verifiedById));
  const sensitive = a.permissions.has('customers.view_sensitive');
  res.json({
    customer: {
      ...row.c,
      email: sensitive ? row.c.email : null,
      tin: maskSensitive(row.c.tin, a),
      purchaseCode: maskSensitive(row.c.purchaseCode, a),
      internalNotes: a.permissions.has('customers.manage') ? row.c.internalNotes : null,
      accountStatus: row.u.status,
      emailVerified: !!row.u.emailVerifiedAt,
      lastLoginAt: row.u.lastLoginAt,
      verifiedBy: verifiedBy?.name ?? null,
    },
    addresses,
    orders: orders.rows,
  });
});

adminCustomersRouter.post('/:id/verification', requirePermission('customers.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const { status, note } = parse(z.object({ status: z.enum(['VERIFIED', 'UNVERIFIED']), note: optionalText(500) }), req.body);
  await withTx(async (tx) => {
    const [c] = await tx.select().from(customers).where(eq(customers.id, id));
    if (!c) throw notFound('Customer');
    await tx
      .update(customers)
      .set({ verificationStatus: status, verifiedById: status === 'VERIFIED' ? a.user.id : null, verifiedAt: status === 'VERIFIED' ? new Date() : null, updatedAt: new Date() })
      .where(eq(customers.id, id));
    await audit(tx, a, { action: `customer.${status === 'VERIFIED' ? 'verify' : 'unverify'}`, entityType: 'customer', entityId: id, summary: `${c.displayName} marked ${status.toLowerCase()}${note ? `: ${note}` : ''}` });
  });
  res.json({ ok: true });
});

adminCustomersRouter.put('/:id', requirePermission('customers.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const input = parse(
    z.object({ internalNotes: optionalText(2000), accountStatus: z.enum(['ACTIVE', 'SUSPENDED']).optional() }),
    req.body,
  );
  await withTx(async (tx) => {
    const [c] = await tx.select().from(customers).where(eq(customers.id, id));
    if (!c) throw notFound('Customer');
    await tx.update(customers).set({ internalNotes: input.internalNotes, updatedAt: new Date() }).where(eq(customers.id, id));
    if (input.accountStatus) await tx.update(users).set({ status: input.accountStatus }).where(eq(users.id, c.userId));
    await audit(tx, a, { action: 'customer.update', entityType: 'customer', entityId: id, summary: `Customer ${c.displayName} updated${input.accountStatus ? ` (account ${input.accountStatus.toLowerCase()})` : ''}` });
  });
  res.json({ ok: true });
});

/* --------------------------------------------- staff-registered customers */

/** Customers without e-mail get an undeliverable placeholder address (RFC 2606 ".invalid"). */
export const PLACEHOLDER_EMAIL_DOMAIN = 'no-email.invalid';

const addressInput = z.object({
  label: z.string().trim().min(1).max(60),
  addressLine: z.string().trim().min(3).max(300),
  district: optionalText(80),
  sector: optionalText(80),
  landmark: optionalText(300),
  contactPhone: phoneSchema.optional().nullable(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

const staffCustomerSchema = z
  .object({
    customerType: z.enum(CUSTOMER_TYPES),
    fullName: z.string().trim().min(2).max(160),
    businessName: optionalText(200),
    phone: phoneSchema,
    email: z.string().trim().toLowerCase().email('Enter a valid email address').max(160).optional().nullable().or(z.literal('')),
    tin: z.string().trim().transform((v) => v.replace(/\s/g, '')).refine((v) => v === '' || /^\d{9}$/.test(v), 'A Rwandan TIN has 9 digits').optional().nullable().transform((v) => v || null),
    purchaseCode: optionalText(50),
    address: addressInput.optional().nullable(),
  })
  .refine((v) => v.customerType !== 'BUSINESS' || !!v.businessName, { message: 'Business name is required', path: ['businessName'] });

/**
 * Registers a customer who orders by phone or at the depot. The account gets
 * a random password nobody knows; if an e-mail address is given the customer
 * can later use "Forgot password" to start using the online portal.
 */
adminCustomersRouter.post('/', requireAnyPermission('customers.manage', 'orders.create'), async (req, res) => {
  const a = authOf(req);
  const input = parse(staffCustomerSchema, req.body);
  if (input.address && !isInRwanda({ lat: input.address.latitude, lng: input.address.longitude })) throw badRequest('The delivery pin must be inside Rwanda.');
  const digits = input.phone.replace(/\D/g, '');
  const email = input.email || `${digits}.${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, '')}@${PLACEHOLDER_EMAIL_DOMAIN}`;
  const passwordHash = await hashPassword(randomToken(24));
  const result = await withTx(async (tx) => {
    const [dupPhone] = await tx.select({ id: customers.id, name: customers.displayName }).from(customers).where(eq(customers.phone, input.phone));
    if (dupPhone) throw conflict(`${dupPhone.name} is already registered with this phone number.`, 'DUPLICATE', { customerId: dupPhone.id });
    if (input.email) {
      const [dupEmail] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${input.email}`);
      if (dupEmail) throw conflict('An account with this e-mail already exists.', 'DUPLICATE');
    }
    const [role] = await tx.select().from(roles).where(eq(roles.code, 'CUSTOMER'));
    const [u] = await tx.insert(users).values({ email, phone: input.phone, fullName: input.fullName, passwordHash, roleId: role.id }).returning();
    const [c] = await tx
      .insert(customers)
      .values({
        userId: u.id,
        customerType: input.customerType,
        displayName: input.customerType === 'BUSINESS' ? input.businessName! : input.fullName,
        contactPerson: input.customerType === 'BUSINESS' ? input.fullName : null,
        phone: input.phone,
        email,
        tin: input.tin,
        purchaseCode: input.purchaseCode,
      })
      .returning();
    let addressId: number | null = null;
    if (input.address) {
      const [addr] = await tx
        .insert(customerAddresses)
        .values({ ...input.address, contactPhone: input.address.contactPhone ?? null, customerId: c.id, latitude: input.address.latitude.toFixed(6), longitude: input.address.longitude.toFixed(6), isDefault: true })
        .returning();
      addressId = addr.id;
    }
    await audit(tx, a, { action: 'customer.create_by_staff', entityType: 'customer', entityId: c.id, summary: `Customer ${c.displayName} registered by staff (${input.email ? 'with e-mail' : 'phone only'})` });
    return { customer: c, addressId };
  });
  res.status(201).json({ customer: { id: result.customer.id, displayName: result.customer.displayName }, addressId: result.addressId });
});

/** Staff add a delivery location for a customer (e.g. while taking a phone order). */
adminCustomersRouter.post('/:id/addresses', requireAnyPermission('customers.manage', 'orders.create'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const input = parse(addressInput, req.body);
  if (!isInRwanda({ lat: input.latitude, lng: input.longitude })) throw badRequest('The delivery pin must be inside Rwanda.');
  const address = await withTx(async (tx) => {
    const [c] = await tx.select().from(customers).where(eq(customers.id, id));
    if (!c) throw notFound('Customer');
    const [addr] = await tx
      .insert(customerAddresses)
      .values({ ...input, contactPhone: input.contactPhone ?? null, customerId: id, latitude: input.latitude.toFixed(6), longitude: input.longitude.toFixed(6) })
      .returning();
    await audit(tx, a, { action: 'customer.address_by_staff', entityType: 'customer', entityId: id, summary: `Delivery location "${input.label}" added for ${c.displayName}` });
    return addr;
  });
  res.status(201).json({ address });
});

/** Lightweight lookup used by the staff order form. */
adminCustomersRouter.get('/:id/addresses', requireAnyPermission('customers.view', 'orders.create'), async (req, res) => {
  const id = parse(idParam, req.params.id);
  res.json({ addresses: await getDb().select().from(customerAddresses).where(and(eq(customerAddresses.customerId, id), isNull(customerAddresses.archivedAt))).orderBy(desc(customerAddresses.isDefault)) });
});
