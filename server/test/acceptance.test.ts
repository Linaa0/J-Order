/**
 * End-to-end acceptance test of the company's flow, through the HTTP API:
 *
 *   Customer orders → Sales accepts and chooses the delivery way → Finance
 *   confirms payment → Storekeeper hands the gas to a driver → Customer
 *   confirms receipt or reports a problem → Sales resolves it.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb } from '../src/db/client';
import { inventory, inventoryMovements, stockReservations } from '../src/db/schema';
import { createUser, expect200, login, registerCustomer, setupApp, setupOperations, TOMORROW, type Client } from './helpers';

let ops: Awaited<ReturnType<typeof setupOperations>>;
let sales: Client, finance: Client, store: Client;
let momoId: number;

type Cust = Awaited<ReturnType<typeof registerCustomer>>;
const kigali: Cust[] = [];
let musanze: Cust;
const ids: Record<string, number> = {};

const stock = async (productId: number) => (await getDb().select().from(inventory).where(eq(inventory.productId, productId)))[0];
const order = async (id: number) => expect200(await sales.get(`/api/admin/orders/${id}`)).body.order;

beforeAll(async () => {
  await setupApp();
  ops = await setupOperations();
  await createUser('ORDER_MANAGER', 'sales@a.test', 'Sales One');
  await createUser('FINANCE_OFFICER', 'finance@a.test', 'Finance');
  await createUser('INVENTORY_MANAGER', 'store@a.test', 'Storekeeper');
  sales = await login('sales@a.test');
  finance = await login('finance@a.test');
  store = await login('store@a.test');
  momoId = expect200(await sales.get('/api/public/payment-methods')).body.methods.find((m: any) => m.code === 'MOBILE_MONEY').id;
});

describe('Customer → Sales → Finance → Store → Customer', () => {
  it('1. customers in and outside Kigali place orders; the app knows their area', async () => {
    for (let i = 0; i < 3; i++) kigali.push(await registerCustomer(-1.95 - i * 0.005, 30.09, { district: i === 2 ? 'Kicukiro' : 'Gasabo' }));
    musanze = await registerCustomer(-1.4995, 29.6345, { district: 'Musanze', business: true, name: 'Lodge' });
    const place = async (c: Cust, items: [number, number][]) =>
      expect200(
        await c.client.post('/api/customer/orders', {
          items: items.map(([productId, quantity]) => ({ productId, quantity })),
          addressId: c.addressId,
          paymentMethodId: momoId,
          preferredDate: TOMORROW(),
        }),
      ).body.order;
    const { p12, p50, p6 } = ops.products;
    ids.a = (await place(kigali[0], [[p12.id, 4]])).id; // 108 kg
    ids.b = (await place(kigali[1], [[p50.id, 2]])).id; // 190 kg
    ids.c = (await place(kigali[2], [[p6.id, 2]])).id; // 29 kg
    ids.m = (await place(musanze, [[p50.id, 25]])).id; // 2,375 kg
    const a = await order(ids.a);
    expect(a).toMatchObject({ status: 'NEW', deliveryArea: 'KIGALI', deliveryWay: null });
    expect((await order(ids.m)).deliveryArea).toBe('OUTSIDE');
    const counts = expect200(await sales.get('/api/admin/task-counts')).body;
    expect(counts.sales).toBe(4);
  });

  it('2. sales accepts each order with a delivery way that serves its area; stock is set aside', async () => {
    // The cycle only serves Kigali, trucks only outside Kigali
    const wrong = await sales.post(`/api/admin/orders/${ids.m}/accept`, { deliveryArea: 'OUTSIDE', deliveryWay: 'CYCLE' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toMatch(/only delivers in Kigali/);
    // Finance and the storekeeper cannot accept orders
    expect((await finance.post(`/api/admin/orders/${ids.a}/accept`, { deliveryArea: 'KIGALI', deliveryWay: 'CYCLE' })).status).toBe(403);
    expect((await store.post(`/api/admin/orders/${ids.a}/accept`, { deliveryArea: 'KIGALI', deliveryWay: 'CYCLE' })).status).toBe(403);

    const before = await stock(ops.products.p12.id);
    for (const id of [ids.a, ids.b, ids.c]) expect200(await sales.post(`/api/admin/orders/${id}/accept`, { deliveryArea: 'KIGALI', deliveryWay: 'CYCLE' }));
    expect200(await sales.post(`/api/admin/orders/${ids.m}/accept`, { deliveryArea: 'OUTSIDE', deliveryWay: 'TRUCK_SMALL' }));
    expect((await stock(ops.products.p12.id)).reservedQty - before.reservedQty).toBe(4);
    const a = await order(ids.a);
    expect(a).toMatchObject({ status: 'AWAITING_PAYMENT', deliveryWay: 'CYCLE', reviewedBy: 'Sales One' });
    // Accepting twice is refused
    expect((await sales.post(`/api/admin/orders/${ids.a}/accept`, { deliveryArea: 'KIGALI', deliveryWay: 'CYCLE' })).status).toBe(422);
  });

  it('3. finance confirms payments; fully paid orders move to the store by themselves', async () => {
    // Customer A declares a Mobile Money payment; finance confirms it
    const a = await order(ids.a);
    expect201(await kigali[0].client.post(`/api/customer/orders/${ids.a}/payments`, { amount: a.total, providerReference: 'MP-A-1' }));
    const queue = expect200(await finance.get('/api/admin/payments/queue')).body.orders;
    const qa = queue.find((o: any) => o.id === ids.a);
    expect(qa.payments[0]).toMatchObject({ status: 'PENDING_VERIFICATION', providerReference: 'MP-A-1' });
    expect((await order(ids.a)).status).toBe('AWAITING_PAYMENT'); // declared is not confirmed
    expect200(await finance.post(`/api/admin/payments/${qa.payments[0].id}/verify`, {}));
    expect((await order(ids.a)).status).toBe('READY_AT_STORE');
    // Sales cannot confirm payments
    expect((await sales.post('/api/admin/payments', { orderId: ids.b, amount: '1', methodId: momoId })).status).toBe(403);
    // Finance records payments it received for the others
    for (const id of [ids.b, ids.c, ids.m]) {
      const o = await order(id);
      expect200(await finance.post('/api/admin/payments', { orderId: id, amount: o.total, methodId: momoId, providerReference: `FIN-${id}` }));
      expect((await order(id)).status).toBe('READY_AT_STORE');
    }
    // A partial payment does not release the order
    const partial = kigali[1];
    const p = expect200(
      await partial.client.post('/api/customer/orders', { items: [{ productId: ops.products.p12.id, quantity: 1 }], addressId: partial.addressId, paymentMethodId: momoId }),
    ).body.order;
    expect200(await sales.post(`/api/admin/orders/${p.id}/accept`, { deliveryArea: 'KIGALI', deliveryWay: 'CYCLE' }));
    expect200(await finance.post('/api/admin/payments', { orderId: p.id, amount: '5000', methodId: momoId, providerReference: `PART-${p.id}` }));
    expect(await order(p.id)).toMatchObject({ status: 'AWAITING_PAYMENT', paymentStatus: 'PARTIALLY_PAID' });
    ids.partial = p.id;
  });

  it('4. sales plans trips: one delivery way per trip, minimum enforced unless sales decides', async () => {
    const planning = expect200(await sales.get('/api/admin/store/planning')).body;
    // Every accepted order is waiting to be planned, paid or not
    expect(planning.orders.map((o: any) => o.id).sort()).toEqual([ids.a, ids.b, ids.c, ids.m, ids.partial].sort());
    // Orders of different delivery ways never go together
    const mixed = await sales.post('/api/admin/store/trips', { orderIds: [ids.a, ids.m] });
    expect(mixed.status).toBe(422);
    expect(mixed.body.error.code).toBe('MIXED_WAYS');
    // 29 kg alone is below the cycle's 100 kg minimum: only if sales says so
    const small = await sales.post('/api/admin/store/trips', { orderIds: [ids.c] });
    expect(small.status).toBe(422);
    expect(small.body.error.code).toBe('BELOW_MINIMUM');
    // The storekeeper and finance do not plan trips
    expect((await store.post('/api/admin/store/trips', { orderIds: [ids.a] })).status).toBe(403);
    expect((await finance.post('/api/admin/store/trips', { orderIds: [ids.a] })).status).toBe(403);
    // Sales plans A + B + the partly paid order on one First Cycle trip
    const t = expect201(await sales.post('/api/admin/store/trips', { orderIds: [ids.a, ids.b, ids.partial] })).body;
    expect(t.trip).toMatchObject({ status: 'PLANNED', deliveryWay: 'CYCLE', orderCount: 3, driverName: null });
    ids.trip = t.trip.id;
    // An order can only be in one trip
    expect((await sales.post('/api/admin/store/trips', { orderIds: [ids.a, ids.c], sendBelowMinimum: true })).status).toBe(422);
    // The store can't hand it over while one order is unpaid
    const notReady = await store.post(`/api/admin/store/trips/${ids.trip}/handover`, { driverName: 'Patrick N.', driverPhone: '0780000101' });
    expect(notReady.status).toBe(422);
    expect(notReady.body.error.code).toBe('NOT_READY');
    expect(notReady.body.error.message).toMatch(/waiting for payment/);
    let counts = expect200(await store.get('/api/admin/task-counts')).body;
    expect(counts).toMatchObject({ store: 0, plannedTrips: 1 });
    // Sales swaps the unpaid order for C; now every order is paid
    expect200(await sales.del(`/api/admin/store/trips/orders/${ids.partial}`));
    expect200(await sales.post(`/api/admin/store/trips/${ids.trip}/orders`, { orderIds: [ids.c] }));
    const trip = expect200(await store.get('/api/admin/store/trips')).body.trips.find((x: any) => x.id === ids.trip);
    expect(trip).toMatchObject({ ready: true, orderCount: 3, totalWeightKg: '327.000', specialCase: false });
    counts = expect200(await store.get('/api/admin/task-counts')).body;
    expect(counts).toMatchObject({ store: 1, toPlan: 2 }); // the truck order and the partly paid one
    // The customer doesn't see a driver for a planned trip
    const cust = expect200(await kigali[0].client.get(`/api/customer/orders/${ids.a}`)).body.order;
    expect(cust.handover).toBeNull();
  });

  it('5. the storekeeper hands the planned trip to a driver; stock leaves the store exactly once', async () => {
    const before = await stock(ops.products.p12.id);
    // Sales cannot hand over; a driver's name and phone are required
    expect((await sales.post(`/api/admin/store/trips/${ids.trip}/handover`, { driverName: 'X Y', driverPhone: '0780000101' })).status).toBe(403);
    expect((await store.post(`/api/admin/store/trips/${ids.trip}/handover`, { driverName: '', driverPhone: '' })).status).toBe(400);
    expect200(await store.post(`/api/admin/store/trips/${ids.trip}/handover`, { driverName: 'Patrick N.', driverPhone: '0780000101', vehiclePlate: 'RC 214 B' }));
    const after = await stock(ops.products.p12.id);
    expect(before.physicalQty - after.physicalQty).toBe(4);
    expect(before.reservedQty - after.reservedQty).toBe(4);
    const a = await order(ids.a);
    expect(a.status).toBe('ON_THE_WAY');
    expect(a.handover).toMatchObject({ status: 'HANDED_OVER', driverName: 'Patrick N.', driverPhone: '+250780000101', handedOverBy: 'Storekeeper' });
    // Handing the same trip over again, or changing it, is refused
    expect((await store.post(`/api/admin/store/trips/${ids.trip}/handover`, { driverName: 'Xavier K.', driverPhone: '0780000999' })).status).toBe(422);
    expect((await sales.del(`/api/admin/store/trips/orders/${ids.a}`)).status).toBe(422);
    expect((await sales.del(`/api/admin/store/trips/${ids.trip}`)).status).toBe(422);
    // The truck order: 2,375 kg fits the First Truck's 2–3.5 t range
    const t = expect201(await sales.post('/api/admin/store/trips', { orderIds: [ids.m] })).body;
    expect(t.load.state).toBe('OK');
    expect200(await store.post(`/api/admin/store/trips/${t.trip.id}/handover`, { driverName: 'Eric N.', driverPhone: '0780000102' }));
    const history = expect200(await store.get('/api/admin/store/handovers')).body;
    expect(history.rows).toHaveLength(2);
    expect(history.rows.find((h: any) => h.id === ids.trip).orders.map((o: any) => o.id).sort()).toEqual([ids.a, ids.b, ids.c].sort());
  });

  it('6. the customer sees who is bringing the gas and confirms receipt', async () => {
    const d = expect200(await kigali[0].client.get(`/api/customer/orders/${ids.a}`)).body.order;
    expect(d.status).toBe('ON_THE_WAY');
    expect(d.handover).toMatchObject({ driverName: 'Patrick N.', driverPhone: '+250780000101' });
    expect(d.handover.handedOverBy).toBeNull(); // staff names stay internal
    const notes = expect200(await kigali[0].client.get('/api/notifications')).body.notifications ?? expect200(await kigali[0].client.get('/api/notifications')).body.rows;
    expect(JSON.stringify(notes)).toMatch(/on the way with Patrick N\./);
    // Another customer cannot confirm it
    expect((await kigali[1].client.post(`/api/customer/orders/${ids.a}/received`)).status).toBe(404);
    expect200(await kigali[0].client.post(`/api/customer/orders/${ids.a}/received`));
    expect(await order(ids.a)).toMatchObject({ status: 'DELIVERED' });
    expect((await order(ids.a)).deliveredAt).toBeTruthy();
    // Sales confirms the truck delivery for a customer who phoned in
    expect200(await sales.post(`/api/admin/orders/${ids.m}/confirm-received`));
    expect((await order(ids.m)).status).toBe('DELIVERED');
  });

  it('7. a customer reports a problem; sales sends it back to the store and it is delivered again', async () => {
    const r = await kigali[1].client.post(`/api/customer/orders/${ids.b}/problem`, { category: 'DAMAGED_OR_LEAKING', description: 'One cylinder leaks at the valve.' });
    expect200(r);
    expect((await order(ids.b)).status).toBe('PROBLEM_REPORTED');
    expect(expect200(await sales.get('/api/admin/task-counts')).body.problems).toBe(1);
    // A second report while one is open is refused
    expect((await kigali[1].client.post(`/api/customer/orders/${ids.b}/problem`, { category: 'OTHER', description: 'again' })).status).toBe(422);
    // Only sales resolves problems
    expect((await store.post(`/api/admin/orders/${ids.b}/resolve`, { outcome: 'RESOLVED', resolution: 'x' })).status).toBe(403);

    const before = await stock(ops.products.p50.id);
    expect200(await sales.post(`/api/admin/orders/${ids.b}/resolve`, { outcome: 'REDELIVER', resolution: 'Replacing the leaking cylinder today.', cylindersReturned: true }));
    const b = await order(ids.b);
    expect(b).toMatchObject({ status: 'READY_AT_STORE', handover: null });
    expect(b.problems[0]).toMatchObject({ outcome: 'REDELIVER', resolvedBy: 'Sales One' });
    const mid = await stock(ops.products.p50.id);
    expect(mid.physicalQty - before.physicalQty).toBe(2); // the two cylinders came back
    expect(mid.reservedQty - before.reservedQty).toBe(2); // and are set aside again

    // It is back in Sales' "to plan" list; Sales plans it again and the store hands it over
    expect(expect200(await sales.get('/api/admin/store/planning')).body.orders.some((o: any) => o.id === ids.b)).toBe(true);
    const re = expect201(await sales.post('/api/admin/store/trips', { orderIds: [ids.b] })).body;
    expect200(await store.post(`/api/admin/store/trips/${re.trip.id}/handover`, { driverName: 'Patrick N.', driverPhone: '0780000101' }));
    const after = await stock(ops.products.p50.id);
    expect(mid.physicalQty - after.physicalQty).toBe(2);
    const moves = await getDb().select().from(inventoryMovements).where(eq(inventoryMovements.movementType, 'DELIVERY'));
    expect(moves.filter((m) => m.productId === ops.products.p50.id && m.quantityDelta === -2)).toHaveLength(2); // first trip + redelivery
    const res = await getDb().select().from(stockReservations).where(eq(stockReservations.orderId, ids.b));
    expect(res.map((x) => x.status).sort()).toEqual(['CONSUMED', 'CONSUMED']);
    expect200(await kigali[1].client.post(`/api/customer/orders/${ids.b}/received`));
  });

  it('8. a problem reported after delivery can be closed as resolved', async () => {
    expect200(await kigali[0].client.post(`/api/customer/orders/${ids.a}/problem`, { category: 'WRONG_ITEMS', description: 'Got 3 cylinders, ordered 4.' }));
    expect200(await sales.post(`/api/admin/orders/${ids.a}/resolve`, { outcome: 'RESOLVED', resolution: 'Brought the missing cylinder.' }));
    const a = expect200(await kigali[0].client.get(`/api/customer/orders/${ids.a}`)).body.order;
    expect(a.status).toBe('RESOLVED');
    expect(a.problems[0]).toMatchObject({ resolution: 'Brought the missing cylinder.', resolvedBy: null });
  });

  it('9. a load below the minimum goes out only when sales decides it is a special case', async () => {
    const c = kigali[2];
    const o = expect200(
      await c.client.post('/api/customer/orders', { items: [{ productId: ops.products.p6.id, quantity: 1 }], addressId: c.addressId, paymentMethodId: momoId }),
    ).body.order; // 14.5 kg
    expect200(await sales.post(`/api/admin/orders/${o.id}/accept`, { deliveryArea: 'KIGALI', deliveryWay: 'CYCLE' }));
    expect200(await finance.post('/api/admin/payments', { orderId: o.id, amount: o.total, methodId: momoId, providerReference: `FIN-${o.id}` }));
    const refused = await sales.post('/api/admin/store/trips', { orderIds: [o.id] });
    expect(refused.body.error).toMatchObject({ code: 'BELOW_MINIMUM' });
    expect(refused.body.error.message).toMatch(/below the 100 kg minimum/);
    const r = expect201(await sales.post('/api/admin/store/trips', { orderIds: [o.id], sendBelowMinimum: true })).body;
    expect(r.trip.specialCase).toBe(true);
    expect200(await store.post(`/api/admin/store/trips/${r.trip.id}/handover`, { driverName: 'Patrick N.', driverPhone: '0780000101' }));
  });

  it('10. management sees the flow in reports and exports', async () => {
    const ov = expect200(await ops.admin.get('/api/admin/reports/overview?preset=last_30_days')).body;
    expect(ov.kpis).toMatchObject({ handovers: 4, problemsReported: 2, waitingFinance: 1, onTheWay: 2 });
    const cycle = ov.charts.byDeliveryWay.find((w: any) => w.way === 'CYCLE');
    expect(cycle).toMatchObject({ handovers: 3, specialCases: 1 });
    for (const type of ['orders', 'handovers', 'problems', 'payments', 'sales', 'inventory', 'customers']) {
      const r = await ops.admin.get(`/api/admin/reports/export/${type}?preset=last_30_days&format=xlsx`);
      expect(r.status).toBe(200);
    }
  });
});

function expect201<T extends { status: number; body: any }>(r: T): T {
  if (r.status !== 201) throw new Error(`Expected 201, got ${r.status}: ${JSON.stringify(r.body)}`);
  return r;
}
