/**
 * Phase 18 acceptance scenario, executed end-to-end through the HTTP API
 * against a real (in-memory) PostgreSQL database.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb } from '../src/db/client';
import { inventory, inventoryMovements } from '../src/db/schema';
import { createDriver, createUser, expect200, login, PNG_1PX, registerCustomer, setupApp, setupOperations, TOMORROW, type Client } from './helpers';

describe('Acceptance scenario: order → grouping → truck → delivery → reports', () => {
  let ops: Awaited<ReturnType<typeof setupOperations>>;
  let orderMgr: Client, dispatcher: Client, finance: Client, driverClient: Client;
  let driverId: number;
  const customers: Awaited<ReturnType<typeof registerCustomer>>[] = [];
  const orders: any[] = [];
  let groupId: number;
  let deliveryId: number;

  beforeAll(async () => {
    await setupApp();
    ops = await setupOperations();
    await createUser('ORDER_MANAGER', 'om@test.test');
    await createUser('DISPATCHER', 'dispatch@test.test');
    await createUser('FINANCE_OFFICER', 'fin@test.test');
    const d = await createDriver('driver@test.test', 'DL-1', '+250788000001');
    driverId = d.id;
    orderMgr = await login('om@test.test');
    dispatcher = await login('dispatch@test.test');
    finance = await login('fin@test.test');
    driverClient = await login('driver@test.test');
  });

  it('1–6. customers register with TIN, purchase code and location, then order several sizes', async () => {
    // Three neighbours in Kimihurura / Kacyiru, one far away in Nyamirambo
    customers.push(await registerCustomer(-1.953, 30.093, { business: true, name: 'Bistro' }));
    customers.push(await registerCustomer(-1.9445, 30.0905, { business: true, name: 'Hotel' }));
    customers.push(await registerCustomer(-1.9565, 30.0985, { name: 'Alice' }));
    customers.push(await registerCustomer(-1.98, 30.044, { name: 'Far Away' }));

    const me = expect200(await customers[0].client.get('/api/customer/profile')).body.profile;
    expect(me.tin).toMatch(/^\d{9}$/);
    expect(me.purchaseCode).toMatch(/^PC-/);

    const methods = expect200(await customers[0].client.get('/api/public/payment-methods')).body.methods;
    const momo = methods.find((m: any) => m.code === 'MOBILE_MONEY');
    const plans = [
      [{ productId: ops.products.p12.id, quantity: 6 }, { productId: ops.products.p50.id, quantity: 2 }], // 162 + 190 = 352 kg
      [{ productId: ops.products.p50.id, quantity: 4 }, { productId: ops.products.p6.id, quantity: 4 }], // 380 + 58 = 438 kg
      [{ productId: ops.products.p12.id, quantity: 2 }], // 54 kg
      [{ productId: ops.products.p12.id, quantity: 1 }], // 27 kg
    ];
    for (const [i, items] of plans.entries()) {
      const r = await customers[i].client.post('/api/customer/orders', {
        items,
        addressId: customers[i].addressId,
        preferredDate: TOMORROW(),
        preferredWindowStart: '08:00',
        preferredWindowEnd: '12:00',
        paymentMethodId: momo.id,
        idempotencyKey: `accept-order-${i}-key`,
      });
      expect(r.status).toBe(201);
      orders.push(r.body.order);
    }
    // 4. calculations
    expect(orders[0]).toMatchObject({ totalQuantity: 8, totalWeightKg: '352.000', subtotal: '263000.00', total: '263000.00', status: 'PENDING', paymentStatus: 'UNPAID' });
    // 6. unique, sequential, human-readable numbers
    const numbers = orders.map((o) => o.orderNumber);
    expect(new Set(numbers).size).toBe(4);
    numbers.forEach((n) => expect(n).toMatch(/^JGO-\d{4}-\d{6}$/));
    expect(Number(numbers[1].slice(-6))).toBe(Number(numbers[0].slice(-6)) + 1);
    // Idempotent re-submit returns the same order rather than a duplicate
    const again = await customers[0].client.post('/api/customer/orders', { items: plans[0], addressId: customers[0].addressId, paymentMethodId: momo.id, idempotencyKey: 'accept-order-0-key' });
    expect(again.status).toBe(200);
    expect(again.body.order.id).toBe(orders[0].id);
    // Customer is notified
    const n = expect200(await customers[0].client.get('/api/notifications')).body.rows;
    expect(n.some((x: any) => x.title.includes(orders[0].orderNumber))).toBe(true);
  });

  it('7–8. staff see the orders, approve them (reserving stock) and verify payments', async () => {
    const list = expect200(await orderMgr.get('/api/admin/orders?status=PENDING')).body;
    expect(list.total).toBe(4);
    const row = list.rows.find((r: any) => r.id === orders[0].id);
    expect(row.items).toHaveLength(2);
    expect(row.tin).toMatch(/^\d{9}$/); // order staff may see the TIN

    for (const o of orders) expect200(await orderMgr.post(`/api/admin/orders/${o.id}/status`, { status: 'APPROVED' }));
    const [inv12] = await getDb().select().from(inventory).where(eq(inventory.productId, ops.products.p12.id));
    expect(inv12.reservedQty).toBe(6 + 2 + 1);

    // Ready for dispatch is blocked until payment is verified
    expect200(await orderMgr.post(`/api/admin/orders/${orders[0].id}/status`, { status: 'PROCESSING' }));
    const blocked = await orderMgr.post(`/api/admin/orders/${orders[0].id}/status`, { status: 'READY_FOR_DISPATCH' });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe('PAYMENT_REQUIRED');

    // Customer declares a Mobile Money payment; finance verifies it
    const pay = await customers[0].client.post(`/api/customer/orders/${orders[0].id}/payments`, { amount: '263000', providerReference: 'MP-ACC-0001' });
    expect(pay.status).toBe(201);
    const pending = expect200(await finance.get('/api/admin/payments?status=PENDING_VERIFICATION')).body.rows;
    expect200(await finance.post(`/api/admin/payments/${pending[0].id}/verify`, {}));
    // Finance records the remaining payments directly
    for (const o of orders.slice(1)) expect200(await finance.post('/api/admin/payments', { orderId: o.id, amount: o.total, methodId: o.paymentMethodId, providerReference: `MP-ACC-${o.id}` }));

    for (const o of orders) {
      if (o.id !== orders[0].id) expect200(await orderMgr.post(`/api/admin/orders/${o.id}/status`, { status: 'PROCESSING' }));
      expect200(await orderMgr.post(`/api/admin/orders/${o.id}/status`, { status: 'READY_FOR_DISPATCH' }));
    }
    const detail = expect200(await orderMgr.get(`/api/admin/orders/${orders[0].id}`)).body.order;
    expect(detail.paymentStatus).toBe('PAID');
    expect(detail.status).toBe('READY_FOR_DISPATCH');
    expect(detail.statusHistory.filter((h: any) => h.field === 'STATUS').map((h: any) => h.toValue)).toEqual(['PENDING', 'APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH']);
    expect(detail.statusHistory.every((h: any) => h.actor)).toBe(true); // who did what
  });

  it('9–12. the grouping engine suggests the nearby orders and the dispatcher confirms the group', async () => {
    const s = expect200(await dispatcher.get('/api/admin/dispatch/suggestions')).body;
    expect(s.groups).toHaveLength(1);
    const g = s.groups[0];
    expect(g.orderIds.sort()).toEqual(orders.slice(0, 3).map((o) => o.id).sort());
    expect(s.singles.map((x: any) => x.orderId)).toEqual([orders[3].id]);
    // 13. combined weight 352 + 438 + 54 = 844 kg; 14. smallest suitable truck is the 2-tonne
    expect(g.totalWeightKg).toBe('844.000');
    expect(g.recommendedTruck.capacityKg).toBe(2000);
    expect(g.route.sequence).toHaveLength(3);

    const created = await dispatcher.post('/api/admin/dispatch/groups', { orderIds: g.orderIds, source: 'SUGGESTED' });
    expect(created.status).toBe(201);
    groupId = created.body.group.id;
    expect(created.body.group.reference).toMatch(/^GROUP-\d{4}-\d{4}$/);
    // Orders stay separate customer orders, now classified as grouped
    const o = expect200(await dispatcher.get(`/api/admin/orders/${orders[0].id}`)).body.order;
    expect(o.classification).toBe('GROUPED');
    expect(o.orderNumber).toBe(orders[0].orderNumber);
    // Suggestions no longer include grouped orders (they are not silently re-suggested)
    const s2 = expect200(await dispatcher.get('/api/admin/dispatch/suggestions')).body;
    expect(s2.groups).toHaveLength(0);
  });

  it('14–16. truck recommendation, truck + driver assignment and delivery plan', async () => {
    const options = expect200(await dispatcher.get('/api/admin/dispatch/truck-options?weightKg=844')).body;
    expect(options.recommendedTruckId).toBe(ops.trucks.t2.id);
    const r = await dispatcher.post('/api/admin/dispatch/deliveries', { groupId, truckId: ops.trucks.t2.id, driverId, acknowledgeWarnings: true });
    expect(r.status).toBe(201);
    deliveryId = r.body.delivery.id;
    expect(r.body.delivery).toMatchObject({ status: 'SCHEDULED', totalWeightKg: '844.000', routeSource: 'STRAIGHT_LINE' });
    const d = expect200(await dispatcher.get(`/api/admin/dispatch/deliveries/${deliveryId}`)).body.delivery;
    expect(d.stops.map((s: any) => s.sequence)).toEqual([1, 2, 3]);
    expect(d.stops.every((s: any) => s.plannedArrival)).toBe(true);
    expect(d.accountability.truck_assigned_by).toBe('dispatch');
    const o = expect200(await dispatcher.get(`/api/admin/orders/${orders[1].id}`)).body.order;
    expect(o.status).toBe('ASSIGNED');
    expect(o.delivery.truck.code).toBe('TRK-2T');
  });

  it('17–21. the driver follows the sequence, records proof of delivery and customers are updated', async () => {
    const trips = expect200(await driverClient.get('/api/driver/trips')).body.trips;
    expect(trips.map((t: any) => t.id)).toContain(deliveryId);
    expect200(await driverClient.post(`/api/driver/trips/${deliveryId}/start`, {}));
    const trip = expect200(await driverClient.get(`/api/driver/trips/${deliveryId}`)).body.trip;
    expect(trip.status).toBe('IN_PROGRESS');
    // Customers receive "on the way"
    const n = expect200(await customers[1].client.get('/api/notifications')).body.rows;
    expect(n.some((x: any) => /on the way/i.test(x.title))).toBe(true);

    // Delivery must have an outcome — missing confirmation is rejected
    const bad = await driverClient.post(`/api/driver/trips/${deliveryId}/stops/${trip.stops[0].id}/complete`, { outcome: 'DELIVERED', recipientName: 'X' });
    expect(bad.status).toBe(400);

    for (const s of trip.stops) {
      expect200(await driverClient.post(`/api/driver/trips/${deliveryId}/stops/${s.id}/arrive`, {}));
      const r = await driverClient.post(`/api/driver/trips/${deliveryId}/stops/${s.id}/complete`, {
        outcome: 'DELIVERED',
        recipientName: `Receiver ${s.sequence}`,
        customerConfirmed: true,
        signatureDataUrl: PNG_1PX,
        clientMutationId: `pod-${s.id}-mutation`,
      });
      expect(r.status).toBe(200);
      expect(r.body.duplicate).toBe(false);
    }
    // Offline replay of the same update is recognised and ignored
    const replay = await driverClient.post(`/api/driver/trips/${deliveryId}/stops/${trip.stops[0].id}/complete`, { outcome: 'DELIVERED', recipientName: 'Receiver 1', customerConfirmed: true, clientMutationId: `pod-${trip.stops[0].id}-mutation` });
    expect(replay.body.duplicate).toBe(true);

    const done = expect200(await dispatcher.get(`/api/admin/dispatch/deliveries/${deliveryId}`)).body.delivery;
    expect(done.status).toBe('COMPLETED');
    const o = expect200(await customers[0].client.get(`/api/customer/orders/${orders[0].id}`)).body.order;
    expect(o.status).toBe('DELIVERED');
    expect(o.proofOfDelivery.recipientName).toBeTruthy();
    expect(o.proofOfDelivery.signaturePath).toMatch(/^\/uploads\/pod\//);
  });

  it('22. inventory is deducted exactly once and reservations are released', async () => {
    const [inv12] = await getDb().select().from(inventory).where(eq(inventory.productId, ops.products.p12.id));
    // 200 received − (6 + 2) delivered; 1 still reserved for the far-away order
    expect(inv12.physicalQty).toBe(192);
    expect(inv12.reservedQty).toBe(1);
    const moves = await getDb().select().from(inventoryMovements).where(eq(inventoryMovements.movementType, 'DELIVERY'));
    // One DELIVERY movement per delivered order line: 2 (order 1) + 2 (order 2) + 1 (order 3)
    expect(moves).toHaveLength(5);
  });

  it('23. management sees completed orders, revenue and delivery reports', async () => {
    const admin = ops.admin;
    const ov = expect200(await admin.get('/api/admin/reports/overview?preset=today')).body;
    expect(ov.kpis.completedDeliveries).toBe(3);
    expect(ov.kpis.quantitySold).toBe(8 + 8 + 2);
    expect(ov.kpis.groupedOrders).toBe(3);
    expect(ov.kpis.singleOrders).toBe(1);
    expect(Number(ov.kpis.paidRevenue)).toBeGreaterThan(0);
    expect(ov.kpis.completedTrips).toBe(1);
    for (const type of ['orders', 'deliveries', 'payments', 'sales', 'inventory', 'fleet', 'customers']) {
      const x = await admin.raw.get(`/api/admin/reports/export/${type}?preset=today&format=xlsx`);
      expect(x.status).toBe(200);
      expect(x.headers['content-type']).toContain('spreadsheetml');
    }
    const pdf = await admin.raw.get('/api/admin/reports/export/deliveries?preset=today&format=pdf');
    expect(pdf.headers['content-type']).toContain('application/pdf');
    // Audit trail answers "who assigned the truck / driver?"
    const audit = expect200(await admin.get(`/api/admin/audit-logs?entityType=delivery&entityId=${deliveryId}`)).body.rows;
    expect(audit.some((a: any) => a.action === 'delivery.plan' && a.actor === 'dispatch')).toBe(true);
    expect(audit.some((a: any) => a.action === 'delivery.start')).toBe(true);
  });
});
