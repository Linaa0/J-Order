/**
 * DEVELOPMENT SAMPLE DATA — never run against production.
 *
 * Every product price, weight, customer and person below is fictional sample
 * data for exercising the system. Names end in "(Sample)" or use the reserved
 * ".test" e-mail domain, and product SKUs start with "SMP-".
 *
 * Orders are moved through the real services (createOrder, acceptOrder,
 * payments, handOver, confirmReceived …) so histories, stock, payments and
 * audit entries stay consistent. The result shows every step of the flow:
 * orders waiting for Sales, Finance and the Storekeeper, orders on the way,
 * a reported problem, and delivered history for the reports.
 */
import { eq, sql } from 'drizzle-orm';
import { kigaliToday, addDays, dayOfWeekKey } from '../lib/time';
import { DEFAULT_SETTINGS } from '@jgo/shared';
import { hashPassword } from '../lib/crypto';
import type { DB } from './client';
import { actorFor } from './actors';
import {
  branches,
  customerAddresses,
  customers,
  handovers,
  inventory,
  inventoryMovements,
  orderStatusHistory,
  orders,
  paymentMethods,
  payments,
  productCategories,
  products,
  roles,
  users,
} from './schema';
import { acceptOrder, confirmReceived, createOrder, reportProblem, resolveProblem } from '../services/orders';
import { receiveStock } from '../services/inventory';
import { recordStaffPayment, submitCustomerPayment } from '../services/payments';
import { handOverTrip, planTrip } from '../services/store';

export const DEV_PASSWORD = 'Passw0rd!Dev';

const STAFF = [
  { email: 'admin@jgo.test', name: 'Aline Uwase (Sample Admin)', role: 'SUPER_ADMIN' },
  { email: 'sales@jgo.test', name: 'Eric Mugisha (Sample Sales)', role: 'ORDER_MANAGER' },
  { email: 'sales2@jgo.test', name: 'Grace Ingabire (Sample Sales)', role: 'ORDER_MANAGER' },
  { email: 'finance@jgo.test', name: 'Jean Bosco Habimana (Sample Finance)', role: 'FINANCE_OFFICER' },
  { email: 'store@jgo.test', name: 'Diane Mukamana (Sample Storekeeper)', role: 'INVENTORY_MANAGER' },
] as const;

// Approximate public coordinates. Kigali customers use the First Cycle; the others need a truck.
const CUSTOMERS: { name: string; type: 'INDIVIDUAL' | 'BUSINESS'; contact?: string; area: string; district: string; lat: number; lng: number; tin?: string; pc?: string }[] = [
  { name: 'Kimihurura Bistro (Sample)', type: 'BUSINESS', contact: 'Sandrine K.', area: 'KG 7 Ave, Kimihurura', district: 'Gasabo', lat: -1.953, lng: 30.093, tin: '100000001', pc: 'PC-SMP-001' },
  { name: 'Hotel Acacia Kacyiru (Sample)', type: 'BUSINESS', contact: 'Fabrice M.', area: 'KG 3 Ave, Kacyiru', district: 'Gasabo', lat: -1.9445, lng: 30.0905, tin: '100000002', pc: 'PC-SMP-002' },
  { name: 'Alice Mutoni (Sample)', type: 'INDIVIDUAL', area: 'KG 9 Ave, Kimihurura', district: 'Gasabo', lat: -1.9565, lng: 30.0985 },
  { name: 'Nyarutarama School Canteen (Sample)', type: 'BUSINESS', contact: 'Head Cook', area: 'KG 13 Ave, Nyarutarama', district: 'Gasabo', lat: -1.9395, lng: 30.104, tin: '100000003', pc: 'PC-SMP-003' },
  { name: 'Remera Fast Food (Sample)', type: 'BUSINESS', contact: 'Yves N.', area: 'KG 11 Ave, Remera', district: 'Gasabo', lat: -1.9575, lng: 30.112, tin: '100000004', pc: 'PC-SMP-004' },
  { name: 'Jean Paul Ndayisaba (Sample)', type: 'INDIVIDUAL', area: 'KG 17 Ave, Kisimenti', district: 'Gasabo', lat: -1.9605, lng: 30.106 },
  { name: 'Kicukiro Bakery (Sample)', type: 'BUSINESS', contact: 'Esther U.', area: 'KK 15 Rd, Kicukiro Centre', district: 'Kicukiro', lat: -1.9705, lng: 30.1025, tin: '100000005', pc: 'PC-SMP-005' },
  { name: 'Claudine Umutoni (Sample)', type: 'INDIVIDUAL', area: 'KK 5 Ave, Gikondo', district: 'Kicukiro', lat: -1.975, lng: 30.082 },
  { name: 'Nyamirambo Guest House (Sample)', type: 'BUSINESS', contact: 'Hassan R.', area: 'KN 2 Ave, Nyamirambo', district: 'Nyarugenge', lat: -1.98, lng: 30.044, tin: '100000007', pc: 'PC-SMP-007' },
  { name: 'Musanze Lodge (Sample)', type: 'BUSINESS', contact: 'Peace A.', area: 'NM 155 St, Musanze town', district: 'Musanze', lat: -1.4995, lng: 29.6345, tin: '100000009', pc: 'PC-SMP-009' },
  { name: 'Huye Campus Canteen (Sample)', type: 'BUSINESS', contact: 'Kitchen manager', area: 'Ngoma, Huye town', district: 'Huye', lat: -2.596, lng: 29.739, tin: '100000010', pc: 'PC-SMP-010' },
  { name: 'Rubavu Beach Hotel (Sample)', type: 'BUSINESS', contact: 'Olivier H.', area: 'Avenue de la Production, Gisenyi', district: 'Rubavu', lat: -1.7025, lng: 29.256, tin: '100000011', pc: 'PC-SMP-011' },
];

const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000);

export async function seedDevData(db: DB, log: (m: string) => void = console.log) {
  const [existing] = await db.select({ n: sql<number>`count(*)::int` }).from(products);
  if (Number(existing.n) > 0) {
    log('Development data already present — skipping seed. Run "npm run db:reset:dev" first to start over.');
    return;
  }
  const hash = await hashPassword(DEV_PASSWORD);
  const roleId = async (code: string) => (await db.select().from(roles).where(eq(roles.code, code)))[0].id;

  await db.insert(branches).values({ name: 'Kigali store (Sample)', address: 'KG 684 St, Kacyiru, Kigali (sample)', latitude: '-1.944000', longitude: '30.089000', isDefault: true, phone: '+250780000000' });

  // ---- staff
  const staffIds: Record<string, number> = {};
  for (const s of STAFF) {
    const [u] = await db.insert(users).values({ email: s.email, fullName: s.name, passwordHash: hash, roleId: await roleId(s.role), phone: null, emailVerifiedAt: new Date() }).returning();
    staffIds[s.email] = u.id;
  }

  // ---- products (DEV SAMPLE values — replace with real data in Products)
  const [refill] = await db.insert(productCategories).values({ name: 'Refills', description: 'Swap your empty cylinder for a full one.', sortOrder: 1 }).returning();
  const [newCyl] = await db.insert(productCategories).values({ name: 'New cylinders', description: 'A new cylinder, filled and ready to use.', sortOrder: 2 }).returning();
  const productRows = await db
    .insert(products)
    .values([
      { sku: 'SMP-R06', name: '6 kg refill', categoryId: refill.id, cylinderSizeKg: '6', deliveryWeightKg: '14.5', unitPrice: '9500', description: 'For small households and one-burner cookers.', sortOrder: 1, lowStockThreshold: 25 },
      { sku: 'SMP-R12', name: '12 kg refill', categoryId: refill.id, cylinderSizeKg: '12', deliveryWeightKg: '27', unitPrice: '18500', description: 'For family kitchens.', sortOrder: 2, lowStockThreshold: 30 },
      { sku: 'SMP-R15', name: '15 kg refill', categoryId: refill.id, cylinderSizeKg: '15', deliveryWeightKg: '32', unitPrice: '23000', description: 'For large families and small eateries.', sortOrder: 3, lowStockThreshold: 20 },
      { sku: 'SMP-R50', name: '50 kg refill', categoryId: refill.id, cylinderSizeKg: '50', deliveryWeightKg: '95', unitPrice: '76000', description: 'For restaurants, hotels, schools and canteens.', sortOrder: 4, lowStockThreshold: 8 },
      { sku: 'SMP-N12', name: '12 kg cylinder with gas', categoryId: newCyl.id, cylinderSizeKg: '12', deliveryWeightKg: '27', unitPrice: '52000', description: 'Your first cylinder: new, filled and ready to connect.', sortOrder: 5, lowStockThreshold: 10 },
    ])
    .returning();
  const P = Object.fromEntries(productRows.map((p) => [p.sku, p.id])) as Record<string, number>;
  const inv = await actorFor(db, staffIds['store@jgo.test']);
  for (const [sku, qty] of [['SMP-R06', 240], ['SMP-R12', 320], ['SMP-R15', 160], ['SMP-R50', 220], ['SMP-N12', 40]] as const) {
    await db.transaction((tx) => receiveStock(tx, inv, { productId: P[sku], quantity: qty, supplierReference: `GRN-SAMPLE-${sku}`, reason: 'Opening stock (dev sample)' }));
  }

  // ---- customers
  const custUserIds: number[] = [];
  for (const [i, c] of CUSTOMERS.entries()) {
    const email = `customer${i + 1}@jgo.test`;
    const phone = `+2507880${String(10000 + i + 1).slice(-5)}`;
    const [u] = await db.insert(users).values({ email, fullName: c.contact ?? c.name.replace(' (Sample)', ''), phone, passwordHash: hash, roleId: await roleId('CUSTOMER'), emailVerifiedAt: new Date() }).returning();
    const [cust] = await db
      .insert(customers)
      .values({ userId: u.id, customerType: c.type, displayName: c.name, contactPerson: c.contact ?? null, phone, email, tin: c.tin ?? null, purchaseCode: c.pc ?? null, verificationStatus: 'VERIFIED', verifiedAt: new Date() })
      .returning();
    await db.insert(customerAddresses).values({ customerId: cust.id, label: c.type === 'BUSINESS' ? 'Business premises' : 'Home', addressLine: c.area, district: c.district, latitude: c.lat.toFixed(6), longitude: c.lng.toFixed(6), isDefault: true });
    custUserIds.push(u.id);
  }

  const [momo] = await db.select().from(paymentMethods).where(eq(paymentMethods.code, 'MOBILE_MONEY'));
  const [bank] = await db.select().from(paymentMethods).where(eq(paymentMethods.code, 'BANK_TRANSFER'));
  const sales = await actorFor(db, staffIds['sales@jgo.test']);
  const fin = await actorFor(db, staffIds['finance@jgo.test']);
  const store = await actorFor(db, staffIds['store@jgo.test']);
  // Sample dates always fall on days the company delivers (Sunday is closed by default).
  const openDay = (offset: number) => {
    let d = addDays(kigaliToday(), offset);
    while (DEFAULT_SETTINGS.scheduling.businessHours[dayOfWeekKey(d)].closed) d = addDays(d, 1);
    return d;
  };
  const today = openDay(0);
  const tomorrow = openDay(1);
  const customer = (ci: number) => actorFor(db, custUserIds[ci]);

  async function place(ci: number, items: [string, number][], opts: { date?: string; win?: [string, string]; method?: number; instructions?: string } = {}) {
    const actor = await customer(ci);
    const [addr] = await db.select().from(customerAddresses).where(eq(customerAddresses.customerId, actor.customerId!));
    const { order } = await db.transaction((tx) =>
      createOrder(tx, actor, actor.customerId!, {
        items: items.map(([sku, quantity]) => ({ productId: P[sku], quantity })),
        addressId: addr.id,
        preferredDate: opts.date ?? null,
        preferredWindowStart: opts.win?.[0] ?? null,
        preferredWindowEnd: opts.win?.[1] ?? null,
        paymentMethodId: opts.method ?? momo.id,
        deliveryInstructions: opts.instructions ?? null,
      }),
    );
    return order;
  }
  /** Sales accepts with the delivery way the app suggests for the area. */
  const accept = async (id: number) => {
    const [o] = await db.select().from(orders).where(eq(orders.id, id));
    const way = o.deliveryArea === 'KIGALI' ? 'CYCLE' : Number(o.totalWeightKg) > 3500 ? 'TRUCK_LARGE' : 'TRUCK_SMALL';
    await db.transaction((tx) => acceptOrder(tx, sales, id, { deliveryArea: o.deliveryArea, deliveryWay: way }));
  };
  const payFull = async (id: number, ref: string) => {
    const [o] = await db.select().from(orders).where(eq(orders.id, id));
    await db.transaction((tx) => recordStaffPayment(tx, fin, { orderId: id, amount: o.total, methodId: o.paymentMethodId, providerReference: ref }));
  };
  const toStore = async (id: number) => {
    await accept(id);
    await payFull(id, `MP-SAMPLE-${id}`);
  };
  /** Sales plans a trip of these orders. */
  const plan = async (ids: number[], belowMinimum = false) => (await db.transaction((tx) => planTrip(tx, sales, { orderIds: ids, sendBelowMinimum: belowMinimum }))).trip.id;
  /** Sales plans the trip, then the storekeeper hands it to the driver. */
  const give = async (ids: number[], driver: [string, string, string?], belowMinimum = false) => {
    const tripId = await plan(ids, belowMinimum);
    await db.transaction((tx) => handOverTrip(tx, store, tripId, { driverName: driver[0], driverPhone: driver[1], vehiclePlate: driver[2] ?? null }));
  };
  const CYCLE_DRIVER: [string, string, string] = ['Patrick Niyonzima (Sample)', '+250780000101', 'RC 214 B'];
  const TRUCK_DRIVER: [string, string, string] = ['Eric Nshimiyimana (Sample)', '+250780000102', 'RAE 507 C'];

  // ---- last week: delivered history (for reports)
  const hist: number[] = [];
  {
    const a = await place(0, [['SMP-R12', 6]]);
    const b = await place(2, [['SMP-R06', 4]]);
    const c = await place(5, [['SMP-R15', 5]]);
    for (const o of [a, b, c]) await toStore(o.id);
    await give([a.id, b.id, c.id], CYCLE_DRIVER); // 162 + 58 + 160 = 380 kg on the cycle
    for (const [o, ci] of [[a, 0], [b, 2], [c, 5]] as const) {
      const actor = await customer(ci);
      await db.transaction((tx) => confirmReceived(tx, actor, o.id, false));
    }
    const d = await place(9, [['SMP-R50', 24]]); // 2,280 kg to Musanze
    await toStore(d.id);
    await give([d.id], TRUCK_DRIVER);
    const dActor = await customer(9);
    await db.transaction((tx) => confirmReceived(tx, dActor, d.id, false));
    // A problem that Sales already resolved
    const e = await place(7, [['SMP-R12', 2], ['SMP-R06', 1]]);
    await toStore(e.id);
    await give([e.id], CYCLE_DRIVER, true);
    const eActor = await customer(7);
    await db.transaction((tx) => reportProblem(tx, eActor, e.id, { category: 'WRONG_ITEMS', description: 'Received one 12 kg cylinder instead of two.' }));
    await db.transaction((tx) => resolveProblem(tx, sales, e.id, { outcome: 'RESOLVED', resolution: 'The missing 12 kg cylinder was brought the next morning (sample).' }));
    hist.push(a.id, b.id, c.id, d.id, e.id);
  }
  // Spread the history over the past week so charts show a trend (dev data only).
  for (const [i, id] of hist.entries()) {
    const when = daysAgo(7 - i);
    await db.update(orders).set({ createdAt: when, deliveredAt: new Date(when.getTime() + 5 * 3600_000) }).where(eq(orders.id, id));
    await db.update(orderStatusHistory).set({ createdAt: when }).where(eq(orderStatusHistory.orderId, id));
    await db.update(payments).set({ paidAt: when, verifiedAt: when }).where(eq(payments.orderId, id));
  }
  await db.update(handovers).set({ createdAt: daysAgo(5), handedOverAt: daysAgo(5) });
  await db.update(inventoryMovements).set({ createdAt: daysAgo(5) }).where(eq(inventoryMovements.movementType, 'DELIVERY'));

  // ---- today: something waiting at every step
  // Waiting for Sales
  await place(1, [['SMP-R50', 2], ['SMP-R12', 3]], { date: tomorrow, win: ['08:00', '12:00'] });
  await place(6, [['SMP-R12', 4]], { date: tomorrow, win: ['12:00', '15:00'], method: bank.id });
  await place(10, [['SMP-R50', 30], ['SMP-R15', 20]], { date: openDay(3), instructions: 'Deliver to the back kitchen gate.' }); // 3,490 kg to Huye

  // Waiting for Finance (one with a Mobile Money payment the customer declared)
  let declaredId = 0;
  {
    const a = await place(3, [['SMP-R50', 3]], { date: tomorrow, win: ['08:00', '12:00'] });
    declaredId = a.id;
    await accept(a.id);
    const actor = await customer(3);
    const [o] = await db.select().from(orders).where(eq(orders.id, a.id));
    await db.transaction((tx) => submitCustomerPayment(tx, actor, { orderId: a.id, amount: o.total, providerReference: `MP-SAMPLE-CUST-${a.id}`, payerPhone: actor.user.phone }));
    const b = await place(11, [['SMP-R50', 40], ['SMP-R12', 20]], { date: openDay(4), method: bank.id }); // 4,340 kg to Rubavu → Second Truck
    await accept(b.id);
  }

  // Paid Kigali orders: Sales has planned two of them on one First Cycle trip (ready for the store),
  // and put the third with the unpaid Nyarutarama order (that trip waits for Finance).
  {
    const ready: number[] = [];
    for (const [ci, items] of [[4, [['SMP-R15', 5], ['SMP-R12', 2]]], [8, [['SMP-R50', 1], ['SMP-R12', 1]]], [2, [['SMP-R06', 2]]]] as const) {
      const o = await place(ci, items as unknown as [string, number][], { date: tomorrow, win: ['08:00', '12:00'] });
      await toStore(o.id);
      ready.push(o.id);
    }
    await plan([ready[0], ready[1]]); // 214 + 122 = 336 kg
    await plan([ready[2], declaredId]); // 29 + 285 = 314 kg, waiting for payment
  }
  {
    const o = await place(9, [['SMP-R50', 12]], { date: openDay(2) }); // 1,140 kg to Musanze — not planned yet (below the 2 t minimum)
    await toStore(o.id);
  }

  // On the way (customer1 can confirm or report a problem)
  {
    const a = await place(0, [['SMP-R12', 8], ['SMP-R06', 4]], { date: today });
    const b = await place(5, [['SMP-R15', 3]], { date: today });
    await toStore(a.id);
    await toStore(b.id);
    await give([a.id, b.id], CYCLE_DRIVER); // 274 + 96 = 370 kg
  }

  // A problem waiting for Sales
  {
    const o = await place(6, [['SMP-R12', 5]], { date: today });
    await toStore(o.id);
    await give([o.id], CYCLE_DRIVER, true);
    const actor = await customer(6);
    await db.transaction((tx) => reportProblem(tx, actor, o.id, { category: 'DAMAGED_OR_LEAKING', description: 'One cylinder smells of gas at the valve. We have put it outside.' }));
  }

  const [{ n: invRows }] = await db.select({ n: sql<number>`count(*)::int` }).from(inventory);
  log(`Development sample data created (${CUSTOMERS.length} customers, ${productRows.length} products, ${invRows} stock rows).`);
  log(`Sample sign-ins (password "${DEV_PASSWORD}"): ${[...STAFF.map((s) => s.email), 'customer1@jgo.test'].join(', ')}`);
}
