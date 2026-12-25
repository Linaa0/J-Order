/** Business-rule, concurrency and security edge cases (Phase 15 / 17). */
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { getDb } from '../src/db/client';
import { actorFor } from '../src/db/actors';
import { inventory, orders as ordersTable, stockReservations } from '../src/db/schema';
import { createOrder } from '../src/services/orders';
import { client, createUser, expect200, login, registerCustomer, setupApp, setupOperations, TOMORROW, type Client, planAndHandOver } from './helpers';

let ops: Awaited<ReturnType<typeof setupOperations>>;
let om: Client, store: Client, fin: Client;
let momoId: number;

async function placeOrder(c: Client, addressId: number, items: { productId: number; quantity: number }[], extra: Record<string, unknown> = {}) {
  const r = await c.post('/api/customer/orders', { items, addressId, paymentMethodId: momoId, preferredDate: TOMORROW(), preferredWindowStart: '08:00', preferredWindowEnd: '12:00', ...extra });
  return r;
}

const accept = (id: number, deliveryArea = 'KIGALI', deliveryWay = 'CYCLE') => om.post(`/api/admin/orders/${id}/accept`, { deliveryArea, deliveryWay });

/** An order that is accepted and fully paid, waiting at the store. */
async function readyOrder(qty = 2, opts: { productId?: number; district?: string; lat?: number; lng?: number } = {}) {
  const cust = await registerCustomer(opts.lat ?? -1.95, opts.lng ?? 30.09, { district: opts.district });
  const o = expect200(await placeOrder(cust.client, cust.addressId, [{ productId: opts.productId ?? ops.products.p12.id, quantity: qty }])).body.order;
  const outside = !!opts.district && !['Gasabo', 'Kicukiro', 'Nyarugenge'].includes(opts.district);
  expect200(await accept(o.id, outside ? 'OUTSIDE' : 'KIGALI', outside ? 'TRUCK_SMALL' : 'CYCLE'));
  expect200(await fin.post('/api/admin/payments', { orderId: o.id, amount: o.total, methodId: momoId, providerReference: `R-${o.id}` }));
  return { ...o, customer: cust };
}

beforeAll(async () => {
  await setupApp();
  ops = await setupOperations();
  await createUser('ORDER_MANAGER', 'om@r.test');
  await createUser('INVENTORY_MANAGER', 'store@r.test');
  await createUser('FINANCE_OFFICER', 'fin@r.test');
  om = await login('om@r.test');
  store = await login('store@r.test');
  fin = await login('fin@r.test');
  const methods = expect200(await om.get('/api/public/payment-methods')).body.methods;
  momoId = methods.find((m: any) => m.code === 'MOBILE_MONEY').id;
});

describe('order numbers', () => {
  it('stay unique when many customers order at the same moment', async () => {
    const cust = await registerCustomer(-1.95, 30.09);
    const db = getDb();
    const [{ id: userId }] = (await db.execute(sql`select user_id as id from customers order by id desc limit 1`) as any).rows;
    const actor = await actorFor(db, userId);
    const results = await Promise.all(
      Array.from({ length: 15 }, () =>
        db.transaction((tx) => createOrder(tx, actor, actor.customerId!, { items: [{ productId: ops.products.p6.id, quantity: 1 }], addressId: cust.addressId, paymentMethodId: momoId })),
      ),
    );
    const nums = results.map((r) => r.order.orderNumber);
    expect(new Set(nums).size).toBe(15);
    const seqs = nums.map((n) => Number(n.slice(-6))).sort((a, b) => a - b);
    expect(seqs[seqs.length - 1] - seqs[0]).toBe(14); // contiguous, no duplicates
  });
});

describe('ordering validation', () => {
  it('rejects empty orders, zero / negative quantities and unknown products', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    expect((await placeOrder(c.client, c.addressId, [])).status).toBe(400);
    expect((await placeOrder(c.client, c.addressId, [{ productId: ops.products.p12.id, quantity: 0 }])).status).toBe(400);
    expect((await placeOrder(c.client, c.addressId, [{ productId: ops.products.p12.id, quantity: -3 }])).status).toBe(400);
    expect((await placeOrder(c.client, c.addressId, [{ productId: 99999, quantity: 1 }])).status).toBe(422);
  });
  it('checks available stock before accepting an order', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    const r = await placeOrder(c.client, c.addressId, [{ productId: ops.products.p50.id, quantity: 150 }, { productId: ops.products.p50.id, quantity: 150 }]);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('INSUFFICIENT_STOCK');
  });
  it('rejects past delivery dates and inverted time windows', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    expect((await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }], { preferredDate: '2020-01-01' })).status).toBe(400);
    expect((await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }], { preferredWindowStart: '12:00', preferredWindowEnd: '08:00' })).status).toBe(400);
  });
  it('uses server-side prices, never client-supplied ones', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    const r = await placeOrder(c.client, c.addressId, [{ productId: ops.products.p12.id, quantity: 1, unitPrice: '1' } as any]);
    expect(r.body.order.total).toBe('18500.00');
  });
});

describe('languages', () => {
  it('saves a language per user and sends their messages in it', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    expect((await c.client.put('/api/auth/language', { language: 'xx' })).status).toBe(400);
    expect200(await c.client.put('/api/auth/language', { language: 'rw' }));
    expect(expect200(await c.client.get('/api/auth/me')).body.user.language).toBe('rw');
    const o = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    const n = expect200(await c.client.get('/api/notifications')).body;
    const rows = n.notifications ?? n.rows;
    expect(rows[0].title).toBe(`Twakiriye itumiza ${o.orderNumber}`);
    // French and Kiswahili too
    expect200(await c.client.put('/api/auth/language', { language: 'sw' }));
    expect200(await c.client.post(`/api/customer/orders/${o.id}/cancel`, { reason: 'Nimebadilisha mawazo' }));
    const rows2 = (await c.client.get('/api/notifications')).body;
    expect((rows2.notifications ?? rows2.rows)[0].title).toBe(`Oda ${o.orderNumber} imeghairiwa`);
  });
});

describe('order flow rules', () => {
  it('cancelling needs a reason and is only possible before the gas leaves the store', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    const o = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    expect((await om.post(`/api/admin/orders/${o.id}/cancel`, { reason: '' })).status).toBe(400);
    expect200(await om.post(`/api/admin/orders/${o.id}/cancel`, { reason: 'Customer cannot be reached' }));
    expect((await accept(o.id)).status).toBe(422);
    const r = await readyOrder(5);
    expect200((await planAndHandOver(om, store, [r.id], undefined, true)).handover);
    expect((await om.post(`/api/admin/orders/${r.id}/cancel`, { reason: 'Too late' })).status).toBe(422);
  });
  it('customers may only cancel before sales accepts the order', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    const o = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    expect200(await accept(o.id));
    const r = await c.client.post(`/api/customer/orders/${o.id}/cancel`, { reason: 'Changed my mind' });
    expect(r.status).toBe(422);
    const o2 = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    expect200(await c.client.post(`/api/customer/orders/${o2.id}/cancel`, { reason: 'Changed my mind' }));
  });
  it('the delivery way can change while the order is in the store, never afterwards', async () => {
    const r = await readyOrder(2, { district: 'Musanze', lat: -1.5, lng: 29.63 });
    expect((await om.put(`/api/admin/orders/${r.id}/delivery-way`, { deliveryArea: 'OUTSIDE', deliveryWay: 'CYCLE' })).status).toBe(400);
    expect200(await om.put(`/api/admin/orders/${r.id}/delivery-way`, { deliveryArea: 'OUTSIDE', deliveryWay: 'TRUCK_LARGE' }));
    // Sales can also correct the area (e.g. the customer is actually in Kigali)
    expect200(await om.put(`/api/admin/orders/${r.id}/delivery-way`, { deliveryArea: 'KIGALI', deliveryWay: 'CYCLE' }));
    const d = expect200(await om.get(`/api/admin/orders/${r.id}`)).body.order;
    expect(d).toMatchObject({ deliveryArea: 'KIGALI', deliveryWay: 'CYCLE' });
    expect200((await planAndHandOver(om, store, [r.id], undefined, true)).handover);
    expect((await om.put(`/api/admin/orders/${r.id}/delivery-way`, { deliveryArea: 'KIGALI', deliveryWay: 'CYCLE' })).status).toBe(422);
  });
  it('receipt and problems are only possible once the gas has left the store', async () => {
    const r = await readyOrder(1);
    expect((await r.customer.client.post(`/api/customer/orders/${r.id}/received`)).status).toBe(422);
    expect((await r.customer.client.post(`/api/customer/orders/${r.id}/problem`, { category: 'LATE', description: 'Still waiting' })).status).toBe(422);
    expect((await om.post(`/api/admin/orders/${r.id}/resolve`, { outcome: 'RESOLVED', resolution: 'Nothing to resolve' })).status).toBe(422);
  });
  it('a problem cannot be reported more than 7 days after delivery', async () => {
    const r = await readyOrder(4);
    expect200((await planAndHandOver(om, store, [r.id])).handover);
    expect200(await r.customer.client.post(`/api/customer/orders/${r.id}/received`));
    await getDb().update(ordersTable).set({ deliveredAt: new Date(Date.now() - 8 * 86400_000) }).where(eq(ordersTable.id, r.id));
    const late = await r.customer.client.post(`/api/customer/orders/${r.id}/problem`, { category: 'OTHER', description: 'Old problem' });
    expect(late.status).toBe(422);
    expect(late.body.error.code).toBe('TOO_LATE');
  });
  it('a truck load over its maximum is recorded as several trips', async () => {
    const a = await readyOrder(40, { productId: ops.products.p50.id, district: 'Huye', lat: -2.6, lng: 29.74 }); // 3,800 kg
    const t = await planAndHandOver(om, store, [a.id], { driverName: 'Truck Driver', driverPhone: '0780000222' });
    expect(t.plan.load).toMatchObject({ state: 'OVER_MAX', trips: 2 });
    expect200(t.handover);
    const d = expect200(await om.get(`/api/admin/orders/${a.id}`)).body.order;
    expect(d.handover).toMatchObject({ status: 'HANDED_OVER', trips: 2 });
  });
  it('cancelling an order or changing its delivery way takes it out of its planned trip', async () => {
    const a = await readyOrder(4);
    const b = await readyOrder(4);
    const plan = expect200(await om.post('/api/admin/store/trips', { orderIds: [a.id, b.id], sendBelowMinimum: true }));
    const tripId = plan.body.trip.id;
    expect200(await om.post(`/api/admin/orders/${a.id}/cancel`, { reason: 'Customer moved' }));
    let trips = expect200(await om.get('/api/admin/store/planning')).body.trips;
    expect(trips.find((t: any) => t.id === tripId).orders.map((o: any) => o.id)).toEqual([b.id]);
    expect200(await om.put(`/api/admin/orders/${b.id}/delivery-way`, { deliveryArea: 'OUTSIDE', deliveryWay: 'TRUCK_SMALL' }));
    trips = expect200(await om.get('/api/admin/store/planning')).body.trips;
    expect(trips.find((t: any) => t.id === tripId)).toBeUndefined(); // the empty trip disappears
    const planning = expect200(await om.get('/api/admin/store/planning')).body;
    expect(planning.orders.some((o: any) => o.id === b.id)).toBe(true); // back in "to plan"
  });
});

describe('inventory reservations', () => {
  it('sets stock aside when sales accepts, releases it on cancellation, never goes negative', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    const [before] = await getDb().select().from(inventory).where(eq(inventory.productId, ops.products.p50.id));
    const o = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p50.id, quantity: 5 }])).body.order;
    expect200(await accept(o.id));
    const [mid] = await getDb().select().from(inventory).where(eq(inventory.productId, ops.products.p50.id));
    expect(mid.reservedQty - before.reservedQty).toBe(5);
    expect200(await om.post(`/api/admin/orders/${o.id}/cancel`, { reason: 'Duplicate' }));
    const [after] = await getDb().select().from(inventory).where(eq(inventory.productId, ops.products.p50.id));
    expect(after.reservedQty).toBe(before.reservedQty);
    expect(after.physicalQty).toBe(before.physicalQty);
    const res = await getDb().select().from(stockReservations).where(eq(stockReservations.orderId, o.id));
    expect(res.every((r) => r.status === 'RELEASED')).toBe(true);
  });
  it('accepting fails when the stock was already set aside for earlier orders', async () => {
    const inv = await login('inv@test.test');
    const [row] = await getDb().select().from(inventory).where(eq(inventory.productId, ops.products.p50.id));
    const available = row.physicalQty - row.reservedQty;
    const a = await registerCustomer(-1.95, 30.09);
    const b = await registerCustomer(-1.95, 30.09);
    const oa = expect200(await placeOrder(a.client, a.addressId, [{ productId: ops.products.p50.id, quantity: available }])).body.order;
    const ob = expect200(await placeOrder(b.client, b.addressId, [{ productId: ops.products.p50.id, quantity: 1 }])).body.order;
    expect200(await accept(oa.id));
    const r = await accept(ob.id);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('INSUFFICIENT_STOCK');
    // Adjustments can't push physical stock below what is set aside
    expect((await inv.post('/api/admin/inventory/adjust', { productId: ops.products.p50.id, quantityDelta: -1, reason: 'Damaged' })).status).toBe(422);
    expect200(await om.post(`/api/admin/orders/${oa.id}/cancel`, { reason: 'cleanup' }));
  });
});

describe('payments', () => {
  it('rejects duplicate provider references and overpayment', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    const o = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p12.id, quantity: 2 }])).body.order; // 37,000
    expect(await (await c.client.post(`/api/customer/orders/${o.id}/payments`, { amount: '50000', providerReference: 'DUP-1' })).status).toBe(422);
    expect((await c.client.post(`/api/customer/orders/${o.id}/payments`, { amount: '10000', providerReference: 'DUP-1' })).status).toBe(201);
    const dup = await fin.post('/api/admin/payments', { orderId: o.id, amount: '10000', methodId: momoId, providerReference: 'DUP-1' });
    expect(dup.status).toBe(409);
    // Partial → then full payment
    const p = expect200(await fin.get(`/api/admin/payments?q=DUP-1`)).body.rows[0];
    expect200(await fin.post(`/api/admin/payments/${p.id}/verify`, {}));
    let d = expect200(await om.get(`/api/admin/orders/${o.id}`)).body.order;
    expect(d).toMatchObject({ paymentStatus: 'PARTIALLY_PAID', amountPaid: '10000.00', outstanding: '27000.00' });
    expect200(await fin.post('/api/admin/payments', { orderId: o.id, amount: '27000', methodId: momoId, providerReference: 'FULL-2' }));
    d = expect200(await om.get(`/api/admin/orders/${o.id}`)).body.order;
    expect(d.paymentStatus).toBe('PAID');
    expect(d.status).toBe('NEW'); // paid early: it still waits for sales, then skips the finance step
    expect((await fin.post('/api/admin/payments', { orderId: o.id, amount: '1', methodId: momoId, providerReference: 'EXTRA' })).status).toBe(422);
  });
});

describe('security & access control', () => {
  it('requires authentication and the CSRF header', async () => {
    const anon = client();
    expect((await anon.get('/api/admin/orders')).status).toBe(401);
    const noHeader = await om.raw.post('/api/admin/orders/1/notes').send({ body: 'x' });
    expect(noHeader.status).toBe(403);
  });
  it("enforces each role's step on the backend", async () => {
    const c = await registerCustomer(-1.95, 30.09);
    const p = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    // The storekeeper cannot accept orders or confirm payments
    expect((await store.post(`/api/admin/orders/${p.id}/accept`, { deliveryArea: 'KIGALI', deliveryWay: 'CYCLE' })).status).toBe(403);
    expect((await store.post('/api/admin/payments', { orderId: p.id, amount: '1', methodId: momoId })).status).toBe(403);
    // Finance cannot accept orders or hand over gas
    expect((await fin.post(`/api/admin/orders/${p.id}/accept`, { deliveryArea: 'KIGALI', deliveryWay: 'CYCLE' })).status).toBe(403);
    expect((await fin.post('/api/admin/store/trips', { orderIds: [p.id] })).status).toBe(403);
    expect((await store.post('/api/admin/store/trips', { orderIds: [p.id] })).status).toBe(403);
    expect((await fin.post('/api/admin/store/trips/1/handover', { driverName: 'Driver', driverPhone: '0780000111' })).status).toBe(403);
    expect((await om.post('/api/admin/store/trips/1/handover', { driverName: 'Driver', driverPhone: '0780000111' })).status).toBe(403);
    // Customers cannot reach staff APIs; the old driver endpoints are gone
    expect((await c.client.get('/api/admin/orders')).status).toBe(403);
    expect((await c.client.get('/api/driver/trips')).status).toBe(404);
  });
  it("customers can only see their own orders", async () => {
    const a = await registerCustomer(-1.95, 30.09);
    const b = await registerCustomer(-1.95, 30.09);
    const o = expect200(await placeOrder(a.client, a.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    expect((await b.client.get(`/api/customer/orders/${o.id}`)).status).toBe(404);
    expect((await b.client.post(`/api/customer/orders/${o.id}/cancel`, { reason: 'not mine' })).status).toBe(404);
    expect((await b.client.post(`/api/customer/orders/${o.id}/payments`, { amount: '1', providerReference: 'X' })).status).toBe(404);
  });
  it('masks TIN and purchase code for roles without sensitive access', async () => {
    const c = await registerCustomer(-1.95, 30.09, { business: true, name: 'Masked' });
    const o = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    const asStore = expect200(await store.get(`/api/admin/orders/${o.id}`)).body.order;
    expect(asStore.customer.tin).toMatch(/^•+\d{3}$/);
    expect(asStore.customer.email).toBeNull();
    const asOm = expect200(await om.get(`/api/admin/orders/${o.id}`)).body.order;
    expect(asOm.customer.tin).toMatch(/^\d{9}$/);
  });
  it('locks an account after repeated failed sign-ins and hides whether an e-mail exists', async () => {
    await createUser('ORDER_MANAGER', 'lock@r.test');
    for (let i = 0; i < 5; i++) expect((await client().post('/api/auth/login', { email: 'lock@r.test', password: 'wrong-password-1' })).status).toBe(401);
    const locked = await client().post('/api/auth/login', { email: 'lock@r.test', password: 'TestPassw0rd!' });
    expect(locked.status).toBe(401);
    expect(locked.body.error.message).toMatch(/locked/);
    const a = await client().post('/api/auth/forgot-password', { email: 'nobody@r.test' });
    const b = await client().post('/api/auth/forgot-password', { email: 'om@r.test' });
    expect(a.body.message).toBe(b.body.message);
  });
  it('rejects weak passwords and invalid TINs at registration', async () => {
    const r = await client().post('/api/auth/register', { customerType: 'BUSINESS', fullName: 'A B', businessName: 'X', email: 'weak@r.test', phone: '+250788999999', tin: '123', password: 'short' });
    expect(r.status).toBe(400);
  });
  it('lets a customer sign up with just name, phone and password, then sign in with the phone in any common format', async () => {
    const c = client();
    const r = await c.post('/api/auth/register', { fullName: 'Phone Only', phone: '078 812 3400', password: 'gasgas12' });
    expect(r.status).toBe(201);
    expect(r.body.devVerificationLink).toBeUndefined();
    const me = expect200(await c.get('/api/auth/me')).body.user;
    expect(me.phone).toBe('+250788123400');
    expect(me.customer.customerType).toBe('INDIVIDUAL');
    for (const identifier of ['0788123400', '+250 788 123 400', '788123400', '250788123400']) {
      expect((await client().post('/api/auth/login', { identifier, password: 'gasgas12' })).status).toBe(200);
    }
    expect((await client().post('/api/auth/login', { identifier: '0788123400', password: 'wrong-pass1' })).status).toBe(401);
    // The same number cannot open a second account, whatever its format
    const dup = await client().post('/api/auth/register', { fullName: 'Twin', phone: '+250788123400', password: 'gasgas12' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.details.fields.phone).toBeTruthy();
    // Forgot-password answers the same for a phone-only account (no e-mail to send to)
    const f = await client().post('/api/auth/forgot-password', { identifier: '0788123400' });
    expect(f.status).toBe(200);
    expect(f.body.devResetLink).toBeUndefined();
  });
  it('only a super admin can change role permissions', async () => {
    const roles = expect200(await ops.admin.get('/api/admin/roles')).body.roles;
    expect(roles.map((r: any) => r.code).sort()).toEqual(['CUSTOMER', 'FINANCE_OFFICER', 'INVENTORY_MANAGER', 'ORDER_MANAGER', 'SUPER_ADMIN']);
    const finRole = roles.find((r: any) => r.code === 'FINANCE_OFFICER');
    expect(finRole.name).toBe('Finance Officer');
    expect(roles.find((r: any) => r.code === 'ORDER_MANAGER').name).toBe('Sales Officer');
    expect((await om.put(`/api/admin/roles/${finRole.id}/permissions`, { permissions: [] })).status).toBe(403);
    expect((await ops.admin.put(`/api/admin/roles/${roles.find((r: any) => r.code === 'SUPER_ADMIN').id}/permissions`, { permissions: [] })).status).toBe(400);
  });
});
