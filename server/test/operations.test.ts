/** Production-readiness features: staff phone orders, go-live checklist, messaging queue, housekeeping. */
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { getDb } from '../src/db/client';
import { ensureBootstrap } from '../src/db/bootstrap';
import { outboundMessages, permissions, rolePermissions, roles, sessions } from '../src/db/schema';
import { cleanup, isUndeliverable, processOutbound } from '../src/services/messaging';
import { createUser, expect200, login, setupApp, setupOperations, TOMORROW, type Client } from './helpers';

let ops: Awaited<ReturnType<typeof setupOperations>>;
let om: Client, disp: Client;
let codId: number;

beforeAll(async () => {
  await setupApp();
  ops = await setupOperations();
  await createUser('ORDER_MANAGER', 'om@o.test');
  await createUser('DISPATCHER', 'disp@o.test');
  om = await login('om@o.test');
  disp = await login('disp@o.test');
  codId = expect200(await om.get('/api/public/payment-methods')).body.methods.find((m: any) => m.code === 'CASH_ON_DELIVERY').id;
});

describe('phone / walk-in orders taken by staff', () => {
  let customerId: number;
  let addressId: number;

  it('registers a phone-only customer with a delivery location', async () => {
    const r = await om.post('/api/admin/customers', {
      customerType: 'INDIVIDUAL',
      fullName: 'Mama Phone Customer',
      phone: '+250788123456',
      email: '',
      address: { label: 'Home', addressLine: 'Near Kimironko market', latitude: -1.949, longitude: 30.126 },
    });
    expect(r.status).toBe(201);
    customerId = r.body.customer.id;
    addressId = r.body.addressId;
    expect(addressId).toBeGreaterThan(0);
    // Duplicate phone numbers are caught
    const dup = await om.post('/api/admin/customers', { customerType: 'INDIVIDUAL', fullName: 'Someone Else', phone: '+250788123456' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.details.customerId).toBe(customerId);
  });

  it('places an order on the customer’s behalf with normal pricing and numbering', async () => {
    const r = await om.post('/api/admin/orders', {
      customerId,
      addressId,
      items: [{ productId: ops.products.p12.id, quantity: 2 }],
      paymentMethodId: codId,
      preferredDate: TOMORROW(),
      staffNote: 'Called at 9:10',
      idempotencyKey: 'staff-order-key-1',
    });
    expect(r.status).toBe(201);
    expect(r.body.order).toMatchObject({ total: '37000.00', status: 'PENDING', totalWeightKg: '54.000' });
    expect(r.body.order.orderNumber).toMatch(/^JGO-\d{4}-\d{6}$/);
    const detail = expect200(await om.get(`/api/admin/orders/${r.body.order.id}`)).body.order;
    expect(detail.notes[0].body).toMatch(/on behalf of the customer\. Called at 9:10/);
    expect(detail.customer.email).toMatch(/\.invalid$/); // placeholder, never e-mailed
    // Same idempotency key → same order
    const again = await om.post('/api/admin/orders', { customerId, addressId, items: [{ productId: ops.products.p12.id, quantity: 2 }], paymentMethodId: codId, idempotencyKey: 'staff-order-key-1' });
    expect(again.status).toBe(200);
    expect(again.body.order.id).toBe(r.body.order.id);
  });

  it('rejects addresses belonging to another customer and roles without permission', async () => {
    const other = expect200(await om.post('/api/admin/customers', { customerType: 'INDIVIDUAL', fullName: 'Other', phone: '+250788999000', address: { label: 'X', addressLine: 'Somewhere', latitude: -1.95, longitude: 30.1 } })).body;
    const bad = await om.post('/api/admin/orders', { customerId, addressId: other.addressId, items: [{ productId: ops.products.p6.id, quantity: 1 }], paymentMethodId: codId });
    expect(bad.status).toBe(400);
    expect((await disp.post('/api/admin/orders', { customerId, addressId, items: [{ productId: ops.products.p6.id, quantity: 1 }], paymentMethodId: codId })).status).toBe(403);
    expect((await disp.post('/api/admin/customers', { customerType: 'INDIVIDUAL', fullName: 'No', phone: '+250788000777' })).status).toBe(403);
  });
});

describe('go-live checklist', () => {
  it('reports what is configured and what is missing', async () => {
    const s = expect200(await ops.admin.get('/api/admin/setup-status')).body;
    const byKey = Object.fromEntries(s.items.map((i: any) => [i.key, i.done]));
    expect(byKey).toMatchObject({ depot: true, products: true, stock: true, trucks: true, drivers: false, company: false, email: false });
    expect(s.ready).toBe(false);
    expect(s.sampleDataPresent).toBe(false);
    expect((await om.get('/api/admin/setup-status')).status).toBe(403);
  });
});

describe('upgrades grant newly introduced permissions', () => {
  it('re-adds a default permission that an older version did not have', async () => {
    const db = getDb();
    const [perm] = await db.select().from(permissions).where(eq(permissions.code, 'orders.create'));
    await db.delete(rolePermissions).where(eq(rolePermissions.permissionId, perm.id));
    await db.delete(permissions).where(eq(permissions.id, perm.id)); // simulate a database from before this permission existed
    await ensureBootstrap();
    const [role] = await db.select().from(roles).where(eq(roles.code, 'ORDER_MANAGER'));
    const rows = await db.execute(sql`select 1 from role_permissions rp join permissions p on p.id = rp.permission_id where rp.role_id = ${role.id} and p.code = 'orders.create'`);
    expect((rows as unknown as { rows: unknown[] }).rows).toHaveLength(1);
  });
});

describe('messaging queue & housekeeping', () => {
  it('never e-mails placeholder addresses and never marks unsent messages as sent', async () => {
    expect(isUndeliverable('250788123456.ab12@no-email.invalid')).toBe(true);
    expect(isUndeliverable('real@person.rw')).toBe(false);
    const db = getDb();
    const [m] = await db.insert(outboundMessages).values({ channel: 'EMAIL', recipient: 'x@no-email.invalid', subject: 's', body: 'b', status: 'QUEUED' }).returning();
    const [n] = await db.insert(outboundMessages).values({ channel: 'EMAIL', recipient: 'real@person.rw', subject: 's', body: 'b', status: 'QUEUED' }).returning();
    await processOutbound();
    const [a] = await db.select().from(outboundMessages).where(eq(outboundMessages.id, m.id));
    const [b] = await db.select().from(outboundMessages).where(eq(outboundMessages.id, n.id));
    expect(a.status).toBe('SKIPPED');
    expect(b.status).toBe('NOT_CONFIGURED'); // no SMTP in tests
  });
  it('removes expired sessions', async () => {
    const db = getDb();
    const [u] = await db.execute(sql`select id from users limit 1`).then((r) => (r as unknown as { rows: { id: number }[] }).rows);
    await db.insert(sessions).values({ id: 'expired-session-hash', userId: u.id, expiresAt: new Date(Date.now() - 3 * 86_400_000) });
    await cleanup();
    expect(await db.select().from(sessions).where(eq(sessions.id, 'expired-session-hash'))).toHaveLength(0);
  });
});
