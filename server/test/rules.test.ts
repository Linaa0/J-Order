/** Business-rule, concurrency and security edge cases (Phase 15 / 17). */
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { getDb } from '../src/db/client';
import { actorFor } from '../src/db/actors';
import { drivers, inventory, orders as ordersTable, stockReservations } from '../src/db/schema';
import { createOrder } from '../src/services/orders';
import { client, createDriver, createUser, expect200, login, registerCustomer, setupApp, setupOperations, TOMORROW, type Client } from './helpers';

let ops: Awaited<ReturnType<typeof setupOperations>>;
let om: Client, disp: Client, fin: Client;
let momoId: number, codId: number;

async function placeOrder(c: Client, addressId: number, items: { productId: number; quantity: number }[], extra: Record<string, unknown> = {}) {
  const r = await c.post('/api/customer/orders', { items, addressId, paymentMethodId: momoId, preferredDate: TOMORROW(), preferredWindowStart: '08:00', preferredWindowEnd: '12:00', ...extra });
  return r;
}

async function readyOrder(lat: number, lng: number, qty = 2, method = codId) {
  const cust = await registerCustomer(lat, lng);
  const o = expect200(await placeOrder(cust.client, cust.addressId, [{ productId: ops.products.p12.id, quantity: qty }], { paymentMethodId: method })).body.order;
  for (const s of ['APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH']) expect200(await om.post(`/api/admin/orders/${o.id}/status`, { status: s }));
  return { ...o, customer: cust };
}

beforeAll(async () => {
  await setupApp();
  ops = await setupOperations();
  await createUser('ORDER_MANAGER', 'om@r.test');
  await createUser('DISPATCHER', 'disp@r.test');
  await createUser('FINANCE_OFFICER', 'fin@r.test');
  om = await login('om@r.test');
  disp = await login('disp@r.test');
  fin = await login('fin@r.test');
  const methods = expect200(await om.get('/api/public/payment-methods')).body.methods;
  momoId = methods.find((m: any) => m.code === 'MOBILE_MONEY').id;
  codId = methods.find((m: any) => m.code === 'CASH_ON_DELIVERY').id;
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
    const r = await placeOrder(c.client, c.addressId, [{ productId: ops.products.p50.id, quantity: 150 }]);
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

describe('order status workflow', () => {
  it('blocks invalid transitions and requires reasons', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    const o = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    expect((await om.post(`/api/admin/orders/${o.id}/status`, { status: 'REJECTED' })).status).toBe(422);
    expect200(await om.post(`/api/admin/orders/${o.id}/status`, { status: 'REJECTED', reason: 'Customer cannot be reached' }));
    for (const s of ['APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH', 'CANCELLED']) {
      expect((await om.post(`/api/admin/orders/${o.id}/status`, { status: s, reason: 'x' })).status).toBe(422);
    }
    // ASSIGNED / DELIVERED can never be set by hand
    const o2 = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    expect((await om.post(`/api/admin/orders/${o2.id}/status`, { status: 'DELIVERED' })).status).toBe(422);
  });
  it('customers may only cancel before processing starts', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    const o = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    expect200(await om.post(`/api/admin/orders/${o.id}/status`, { status: 'APPROVED' }));
    const r = await c.client.post(`/api/customer/orders/${o.id}/cancel`, { reason: 'Changed my mind' });
    expect(r.status).toBe(422);
  });
});

describe('inventory reservations', () => {
  it('reserves on approval, releases on cancellation, never goes negative', async () => {
    const c = await registerCustomer(-1.95, 30.09);
    const [before] = await getDb().select().from(inventory).where(eq(inventory.productId, ops.products.p50.id));
    const o = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p50.id, quantity: 5 }])).body.order;
    expect200(await om.post(`/api/admin/orders/${o.id}/status`, { status: 'APPROVED' }));
    const [mid] = await getDb().select().from(inventory).where(eq(inventory.productId, ops.products.p50.id));
    expect(mid.reservedQty - before.reservedQty).toBe(5);
    expect200(await om.post(`/api/admin/orders/${o.id}/status`, { status: 'CANCELLED', reason: 'Duplicate' }));
    const [after] = await getDb().select().from(inventory).where(eq(inventory.productId, ops.products.p50.id));
    expect(after.reservedQty).toBe(before.reservedQty);
    expect(after.physicalQty).toBe(before.physicalQty);
    const res = await getDb().select().from(stockReservations).where(eq(stockReservations.orderId, o.id));
    expect(res.every((r) => r.status === 'RELEASED')).toBe(true);
  });
  it('approval fails when stock was taken by earlier approvals', async () => {
    const inv = await login('inv@test.test');
    const [row] = await getDb().select().from(inventory).where(eq(inventory.productId, ops.products.p50.id));
    const available = row.physicalQty - row.reservedQty;
    const a = await registerCustomer(-1.95, 30.09);
    const b = await registerCustomer(-1.95, 30.09);
    const oa = expect200(await placeOrder(a.client, a.addressId, [{ productId: ops.products.p50.id, quantity: available }])).body.order;
    const ob = expect200(await placeOrder(b.client, b.addressId, [{ productId: ops.products.p50.id, quantity: 1 }])).body.order;
    expect200(await om.post(`/api/admin/orders/${oa.id}/status`, { status: 'APPROVED' }));
    const r = await om.post(`/api/admin/orders/${ob.id}/status`, { status: 'APPROVED' });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('INSUFFICIENT_STOCK');
    // Adjustments can't push physical stock below what is reserved
    expect((await inv.post('/api/admin/inventory/adjust', { productId: ops.products.p50.id, quantityDelta: -1, reason: 'Damaged' })).status).toBe(422);
    expect200(await om.post(`/api/admin/orders/${oa.id}/status`, { status: 'CANCELLED', reason: 'cleanup' }));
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
    expect(d.status).toBe('PENDING'); // payment status is independent of order status
    expect((await fin.post('/api/admin/payments', { orderId: o.id, amount: '1', methodId: momoId, providerReference: 'EXTRA' })).status).toBe(422);
  });
});

describe('grouping and dispatch rules', () => {
  it('an order can belong to only one active group, and ineligible orders cannot be grouped', async () => {
    const a = await readyOrder(-1.953, 30.093);
    const b = await readyOrder(-1.9445, 30.0905);
    const c = await readyOrder(-1.9565, 30.0985);
    const g1 = await disp.post('/api/admin/dispatch/groups', { orderIds: [a.id, b.id], acknowledgeWarnings: true });
    expect(g1.status).toBe(201);
    const g2 = await disp.post('/api/admin/dispatch/groups', { orderIds: [a.id, c.id], acknowledgeWarnings: true });
    expect(g2.status).toBe(409);
    expect(g2.body.error.code).toBe('ALREADY_GROUPED');
    // Pending (unapproved) and cancelled orders are rejected
    const cust = await registerCustomer(-1.95, 30.095);
    const pending = expect200(await placeOrder(cust.client, cust.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    expect((await disp.post('/api/admin/dispatch/groups', { orderIds: [c.id, pending.id], acknowledgeWarnings: true })).status).toBe(422);
    // Dissolve to clean up
    expect200(await disp.post(`/api/admin/dispatch/groups/${g1.body.group.id}/dissolve`, { reason: 'test cleanup' }));
  });

  it('splits and merges groups while keeping at least two orders each', async () => {
    const os = [await readyOrder(-1.953, 30.093, 1), await readyOrder(-1.9445, 30.0905, 1), await readyOrder(-1.9565, 30.0985, 1), await readyOrder(-1.955, 30.095, 1)];
    const g = expect200(await disp.post('/api/admin/dispatch/groups', { orderIds: os.map((o) => o.id), acknowledgeWarnings: true })).body.group;
    expect((await disp.post(`/api/admin/dispatch/groups/${g.id}/split`, { orderIds: [os[0].id, os[1].id, os[2].id], acknowledgeWarnings: true })).status).toBe(422);
    const split = await disp.post(`/api/admin/dispatch/groups/${g.id}/split`, { orderIds: [os[2].id, os[3].id], acknowledgeWarnings: true });
    expect(split.status).toBe(201);
    const merged = await disp.post('/api/admin/dispatch/groups/merge', { groupIds: [g.id, split.body.group.id], acknowledgeWarnings: true });
    expect(merged.status).toBe(200);
    const detail = expect200(await disp.get(`/api/admin/dispatch/groups/${g.id}`)).body.group;
    expect(detail.orders).toHaveLength(4);
    // Removing orders down to one dissolves the group
    await disp.del(`/api/admin/dispatch/groups/${g.id}/orders/${os[0].id}?reason=t`);
    await disp.del(`/api/admin/dispatch/groups/${g.id}/orders/${os[1].id}?reason=t`);
    const last = await disp.del(`/api/admin/dispatch/groups/${g.id}/orders/${os[2].id}?reason=t`);
    expect(last.body.dissolved).toBe(true);
    const [o3] = await getDb().select().from(ordersTable).where(eq(ordersTable.id, os[3].id));
    expect(o3.classification).toBe('SINGLE');
  });

  it('enforces truck capacity, availability and driver eligibility', async () => {
    // 75 × 27 kg = 2,025 kg — too heavy for the 2-tonne truck
    const heavy = await readyOrder(-1.96, 30.1, 75);
    const tooSmall = await disp.post('/api/admin/dispatch/deliveries', { orderId: heavy.id, truckId: ops.trucks.t2.id, acknowledgeWarnings: true });
    expect(tooSmall.status).toBe(422);
    expect(tooSmall.body.error.code).toBe('TRUCK_UNSUITABLE');
    const opts = expect200(await disp.get('/api/admin/dispatch/truck-options?weightKg=2025')).body;
    expect(opts.recommendedTruckId).toBe(ops.trucks.t35.id);

    const offDuty = await createDriver('off@r.test', 'DL-OFF', '+250788111111');
    await getDb().update(drivers).set({ status: 'OFF_DUTY' }).where(eq(drivers.id, offDuty.id));
    const r1 = await disp.post('/api/admin/dispatch/deliveries', { orderId: heavy.id, truckId: ops.trucks.t35.id, driverId: offDuty.id, acknowledgeWarnings: true });
    expect(r1.status).toBe(422);
    expect(r1.body.error.code).toBe('DRIVER_INELIGIBLE');

    const ok = await disp.post('/api/admin/dispatch/deliveries', { orderId: heavy.id, truckId: ops.trucks.t35.id, acknowledgeWarnings: true });
    expect(ok.status).toBe(201);
    // The same truck cannot be double-booked
    const other = await readyOrder(-1.96, 30.1, 1);
    const dbl = await disp.post('/api/admin/dispatch/deliveries', { orderId: other.id, truckId: ops.trucks.t35.id, acknowledgeWarnings: true });
    expect(dbl.status).toBe(422);
    expect(dbl.body.error.message).toMatch(/already booked/);
    // A truck in maintenance can't be assigned and a booked truck can't be sent to maintenance
    expect((await ops.admin.post(`/api/admin/fleet/trucks/${ops.trucks.t35.id}/status`, { maintenanceStatus: 'IN_MAINTENANCE' })).status).toBe(422);
    expect200(await ops.admin.post(`/api/admin/fleet/trucks/${ops.trucks.t45.id}/status`, { maintenanceStatus: 'IN_MAINTENANCE' }));
    expect((await disp.post('/api/admin/dispatch/deliveries', { orderId: other.id, truckId: ops.trucks.t45.id, acknowledgeWarnings: true })).status).toBe(422);
    expect200(await ops.admin.post(`/api/admin/fleet/trucks/${ops.trucks.t45.id}/status`, { maintenanceStatus: 'OK' }));
    // Cancelling a trip before departure returns orders to the queue
    expect200(await disp.post(`/api/admin/dispatch/deliveries/${ok.body.delivery.id}/cancel`, { reason: 'Truck reassigned' }));
    const [h] = await getDb().select().from(ordersTable).where(eq(ordersTable.id, heavy.id));
    expect(h.status).toBe('READY_FOR_DISPATCH');
  });

  it('a failed delivery keeps stock reserved and can be rescheduled', async () => {
    const d = await createDriver('drv2@r.test', 'DL-2', '+250788222222');
    const o = await readyOrder(-1.97, 30.1, 3);
    const del = expect200(await disp.post('/api/admin/dispatch/deliveries', { orderId: o.id, truckId: ops.trucks.t2.id, driverId: d.id, acknowledgeWarnings: true })).body.delivery;
    const drv = await login('drv2@r.test');
    expect200(await drv.post(`/api/driver/trips/${del.id}/start`, {}));
    const trip = expect200(await drv.get(`/api/driver/trips/${del.id}`)).body.trip;
    expect((await drv.post(`/api/driver/trips/${del.id}/stops/${trip.stops[0].id}/complete`, { outcome: 'FAILED' })).status).toBe(400);
    expect200(await drv.post(`/api/driver/trips/${del.id}/stops/${trip.stops[0].id}/complete`, { outcome: 'FAILED', failureReason: 'CUSTOMER_UNAVAILABLE' }));
    const [after] = await getDb().select().from(ordersTable).where(eq(ordersTable.id, o.id));
    expect(after.status).toBe('FAILED_DELIVERY');
    const res = await getDb().select().from(stockReservations).where(eq(stockReservations.orderId, o.id));
    expect(res.every((r) => r.status === 'ACTIVE')).toBe(true);
    expect(expect200(await disp.get(`/api/admin/dispatch/deliveries/${del.id}`)).body.delivery.status).toBe('PARTIALLY_COMPLETED');
    expect200(await om.post(`/api/admin/orders/${o.id}/status`, { status: 'READY_FOR_DISPATCH', reason: 'Rescheduled' }));
  });
});

describe('security & access control', () => {
  it('requires authentication and the CSRF header', async () => {
    const anon = client();
    expect((await anon.get('/api/admin/orders')).status).toBe(401);
    const noHeader = await om.raw.post('/api/admin/orders/1/notes').send({ body: 'x' });
    expect(noHeader.status).toBe(403);
  });
  it('enforces permissions on the backend', async () => {
    const o = await readyOrder(-1.95, 30.09, 1);
    // Dispatcher cannot approve orders or verify payments
    const c = await registerCustomer(-1.95, 30.09);
    const p = expect200(await placeOrder(c.client, c.addressId, [{ productId: ops.products.p6.id, quantity: 1 }])).body.order;
    expect((await disp.post(`/api/admin/orders/${p.id}/status`, { status: 'APPROVED' })).status).toBe(403);
    expect((await disp.post('/api/admin/payments', { orderId: p.id, amount: '1', methodId: momoId })).status).toBe(403);
    // Finance cannot plan deliveries
    expect((await fin.post('/api/admin/dispatch/deliveries', { orderId: o.id, truckId: ops.trucks.t2.id })).status).toBe(403);
    // Customers and drivers cannot reach staff APIs
    expect((await c.client.get('/api/admin/orders')).status).toBe(403);
    await createDriver('drv3@r.test', 'DL-3', '+250788333333');
    const drv = await login('drv3@r.test');
    expect((await drv.get('/api/admin/orders')).status).toBe(403);
    expect((await drv.get('/api/customer/orders')).status).toBe(403);
    // Drivers only see their own trips
    expect((await drv.get('/api/driver/trips/1')).status).toBe(404);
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
    const asDispatcher = expect200(await disp.get(`/api/admin/orders/${o.id}`)).body.order;
    expect(asDispatcher.customer.tin).toMatch(/^•+\d{3}$/);
    expect(asDispatcher.customer.email).toBeNull();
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
  it('only a super admin can change role permissions', async () => {
    const roles = expect200(await ops.admin.get('/api/admin/roles')).body.roles;
    const dispRole = roles.find((r: any) => r.code === 'DISPATCHER');
    expect((await om.put(`/api/admin/roles/${dispRole.id}/permissions`, { permissions: [] })).status).toBe(403);
    expect((await ops.admin.put(`/api/admin/roles/${roles.find((r: any) => r.code === 'SUPER_ADMIN').id}/permissions`, { permissions: [] })).status).toBe(400);
  });
});
