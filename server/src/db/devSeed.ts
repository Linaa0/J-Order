/**
 * DEVELOPMENT SAMPLE DATA — never run against production.
 *
 * Every product price, weight, customer, truck and person below is fictional
 * sample data for exercising the system. Names end in "(Sample)" or use the
 * reserved ".test" e-mail domain, and products are marked "DEV SAMPLE" so they
 * cannot be mistaken for real company information.
 *
 * Orders are created through the real services (createOrder, transitionOrder,
 * planDelivery, completeStop …) so all histories, reservations, payments and
 * audit entries are consistent.
 */
import { eq, sql } from 'drizzle-orm';
import { kigaliToday, addDays } from '../lib/time';
import { hashPassword } from '../lib/crypto';
import type { DB } from './client';
import { actorFor } from './actors';
import {
  branches,
  customerAddresses,
  customers,
  deliveries,
  deliveryStops,
  drivers,
  orders,
  paymentMethods,
  productCategories,
  products,
  roles,
  trucks,
  users,
  inventory,
  inventoryMovements,
  payments,
  orderStatusHistory,
} from './schema';
import { createOrder, transitionOrder } from '../services/orders';
import { receiveStock } from '../services/inventory';
import { recordStaffPayment } from '../services/payments';
import { createGroup, planDelivery, removeOrderFromGroupHook } from '../services/dispatch';
import { completeStop, startTrip } from '../services/driver';

export const DEV_PASSWORD = 'Passw0rd!Dev';

const STAFF = [
  { email: 'admin@jgo.test', name: 'Aline Uwase (Sample Admin)', role: 'SUPER_ADMIN' },
  { email: 'orders@jgo.test', name: 'Eric Mugisha (Sample Orders)', role: 'ORDER_MANAGER' },
  { email: 'dispatch@jgo.test', name: 'Grace Ingabire (Sample Dispatcher)', role: 'DISPATCHER' },
  { email: 'finance@jgo.test', name: 'Jean Bosco Habimana (Sample Finance)', role: 'FINANCE_OFFICER' },
  { email: 'inventory@jgo.test', name: 'Diane Mukamana (Sample Inventory)', role: 'INVENTORY_MANAGER' },
] as const;

const DRIVERS = [
  { email: 'driver1@jgo.test', name: 'Patrick Niyonzima (Sample Driver)', phone: '+250780000101', licence: 'DL-SAMPLE-0101' },
  { email: 'driver2@jgo.test', name: 'Claude Nshimiyimana (Sample Driver)', phone: '+250780000102', licence: 'DL-SAMPLE-0102' },
  { email: 'driver3@jgo.test', name: 'Olivier Hakizimana (Sample Driver)', phone: '+250780000103', licence: 'DL-SAMPLE-0103' },
];

// Kigali neighbourhood pins (approximate public coordinates) — clusters make grouping visible.
const CUSTOMERS: { name: string; type: 'INDIVIDUAL' | 'BUSINESS'; contact?: string; area: string; district: string; lat: number; lng: number; tin?: string; pc?: string }[] = [
  { name: 'Kimihurura Bistro (Sample)', type: 'BUSINESS', contact: 'Sandrine K.', area: 'KG 7 Ave, Kimihurura', district: 'Gasabo', lat: -1.9530, lng: 30.0930, tin: '100000001', pc: 'PC-SMP-001' },
  { name: 'Hotel Acacia Kacyiru (Sample)', type: 'BUSINESS', contact: 'Fabrice M.', area: 'KG 3 Ave, Kacyiru', district: 'Gasabo', lat: -1.9445, lng: 30.0905, tin: '100000002', pc: 'PC-SMP-002' },
  { name: 'Alice Mutoni (Sample)', type: 'INDIVIDUAL', area: 'KG 9 Ave, Kimihurura', district: 'Gasabo', lat: -1.9565, lng: 30.0985 },
  { name: 'Nyarutarama School Canteen (Sample)', type: 'BUSINESS', contact: 'Head Cook', area: 'KG 13 Ave, Nyarutarama', district: 'Gasabo', lat: -1.9395, lng: 30.1040, tin: '100000003', pc: 'PC-SMP-003' },
  { name: 'Remera Fast Food (Sample)', type: 'BUSINESS', contact: 'Yves N.', area: 'KG 11 Ave, Remera', district: 'Gasabo', lat: -1.9575, lng: 30.1120, tin: '100000004', pc: 'PC-SMP-004' },
  { name: 'Jean Paul Ndayisaba (Sample)', type: 'INDIVIDUAL', area: 'KG 17 Ave, Kisimenti', district: 'Gasabo', lat: -1.9605, lng: 30.1060 },
  { name: 'Kicukiro Bakery (Sample)', type: 'BUSINESS', contact: 'Esther U.', area: 'KK 15 Rd, Kicukiro Centre', district: 'Kicukiro', lat: -1.9705, lng: 30.1025, tin: '100000005', pc: 'PC-SMP-005' },
  { name: 'Niboye Restaurant (Sample)', type: 'BUSINESS', contact: 'Moses B.', area: 'KK 31 Ave, Niboye', district: 'Kicukiro', lat: -1.9800, lng: 30.1040, tin: '100000006', pc: 'PC-SMP-006' },
  { name: 'Claudine Umutoni (Sample)', type: 'INDIVIDUAL', area: 'KK 5 Ave, Gikondo', district: 'Kicukiro', lat: -1.9750, lng: 30.0820 },
  { name: 'Nyamirambo Guest House (Sample)', type: 'BUSINESS', contact: 'Hassan R.', area: 'KN 2 Ave, Nyamirambo', district: 'Nyarugenge', lat: -1.9800, lng: 30.0440, tin: '100000007', pc: 'PC-SMP-007' },
  { name: 'Kanombe Family (Sample)', type: 'INDIVIDUAL', area: 'KK 40 St, Kanombe', district: 'Kicukiro', lat: -1.9660, lng: 30.1500 },
  { name: 'Gisozi Hostel (Sample)', type: 'BUSINESS', contact: 'Vestine I.', area: 'KG 14 Ave, Gisozi', district: 'Gasabo', lat: -1.9210, lng: 30.0640, tin: '100000008', pc: 'PC-SMP-008' },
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

  // ---- branch / depot
  await db.insert(branches).values({ name: 'Kigali Depot (Sample)', address: 'Gikondo Industrial Area, Kigali (sample location)', latitude: '-1.968500', longitude: '30.076000', isDefault: true, phone: '+250780000000' });

  // ---- staff
  const staffIds: Record<string, number> = {};
  for (const s of STAFF) {
    const [u] = await db.insert(users).values({ email: s.email, fullName: s.name, passwordHash: hash, roleId: await roleId(s.role), phone: null, emailVerifiedAt: new Date() }).returning();
    staffIds[s.role] = u.id;
  }

  // ---- products (DEV SAMPLE values — replace with real data in Products)
  const [refill] = await db.insert(productCategories).values({ name: 'LPG Refill (cylinder exchange)', description: 'Exchange an empty cylinder for a full one.', sortOrder: 1 }).returning();
  const [newCyl] = await db.insert(productCategories).values({ name: 'New cylinder + gas', description: 'A new cylinder supplied with gas.', sortOrder: 2 }).returning();
  const productRows = await db
    .insert(products)
    .values([
      { sku: 'SMP-R06', name: '6 kg LPG refill', categoryId: refill.id, cylinderSizeKg: '6', deliveryWeightKg: '14.5', unitPrice: '9500', description: 'DEV SAMPLE price and weight — configure real values in Products.', sortOrder: 1, lowStockThreshold: 25 },
      { sku: 'SMP-R12', name: '12 kg LPG refill', categoryId: refill.id, cylinderSizeKg: '12', deliveryWeightKg: '27', unitPrice: '18500', description: 'DEV SAMPLE price and weight — configure real values in Products.', sortOrder: 2, lowStockThreshold: 30 },
      { sku: 'SMP-R15', name: '15 kg LPG refill', categoryId: refill.id, cylinderSizeKg: '15', deliveryWeightKg: '32', unitPrice: '23000', description: 'DEV SAMPLE price and weight — configure real values in Products.', sortOrder: 3, lowStockThreshold: 20 },
      { sku: 'SMP-R50', name: '50 kg LPG refill (commercial)', categoryId: refill.id, cylinderSizeKg: '50', deliveryWeightKg: '95', unitPrice: '76000', description: 'DEV SAMPLE price and weight — configure real values in Products.', sortOrder: 4, lowStockThreshold: 8 },
      { sku: 'SMP-N12', name: '12 kg cylinder + gas (new)', categoryId: newCyl.id, cylinderSizeKg: '12', deliveryWeightKg: '27', unitPrice: '52000', description: 'DEV SAMPLE price and weight — configure real values in Products.', sortOrder: 5, lowStockThreshold: 10 },
    ])
    .returning();
  const P = Object.fromEntries(productRows.map((p) => [p.sku, p.id])) as Record<string, number>;
  const inv = await actorFor(db, staffIds.INVENTORY_MANAGER);
  for (const [sku, qty] of [['SMP-R06', 240], ['SMP-R12', 320], ['SMP-R15', 160], ['SMP-R50', 60], ['SMP-N12', 40]] as const) {
    await db.transaction((tx) => receiveStock(tx, inv, { productId: P[sku], quantity: qty, supplierReference: `GRN-SAMPLE-${sku}`, reason: 'Opening stock (dev sample)' }));
  }

  // ---- drivers & trucks
  const driverIds: number[] = [];
  for (const d of DRIVERS) {
    const [u] = await db.insert(users).values({ email: d.email, fullName: d.name, phone: d.phone, passwordHash: hash, roleId: await roleId('DRIVER'), emailVerifiedAt: new Date() }).returning();
    const [dr] = await db.insert(drivers).values({ userId: u.id, licenseNumber: d.licence, licenseExpiry: addDays(kigaliToday(), 400), phone: d.phone }).returning();
    driverIds.push(dr.id);
  }
  const truckRows = await db
    .insert(trucks)
    .values([
      { code: 'TRK-01', registrationNumber: 'RAD 214 B', capacityKg: 2000, make: 'Isuzu', model: 'NPR (sample)', year: 2021, defaultDriverId: driverIds[0] },
      { code: 'TRK-02', registrationNumber: 'RAE 507 C', capacityKg: 3500, make: 'Isuzu', model: 'NQR (sample)', year: 2020, defaultDriverId: driverIds[1] },
      { code: 'TRK-03', registrationNumber: 'RAF 880 D', capacityKg: 4500, make: 'Mitsubishi', model: 'Fuso (sample)', year: 2019, defaultDriverId: driverIds[2] },
      { code: 'TRK-04', registrationNumber: 'RAD 991 A', capacityKg: 2000, make: 'Toyota', model: 'Dyna (sample)', year: 2018, maintenanceStatus: 'IN_MAINTENANCE', notes: 'Brake service (sample)' },
    ])
    .returning();
  for (let i = 0; i < 3; i++) await db.update(drivers).set({ defaultTruckId: truckRows[i].id }).where(eq(drivers.id, driverIds[i]));

  // ---- customers
  const custUserIds: number[] = [];
  for (const [i, c] of CUSTOMERS.entries()) {
    const email = `customer${i + 1}@jgo.test`;
    const phone = `+2507880${String(10000 + i).slice(-5)}`;
    const [u] = await db.insert(users).values({ email, fullName: c.contact ?? c.name.replace(' (Sample)', ''), phone, passwordHash: hash, roleId: await roleId('CUSTOMER'), emailVerifiedAt: new Date() }).returning();
    const [cust] = await db
      .insert(customers)
      .values({
        userId: u.id,
        customerType: c.type,
        displayName: c.name,
        contactPerson: c.contact ?? null,
        phone,
        email,
        tin: c.tin ?? null,
        purchaseCode: c.pc ?? null,
        verificationStatus: i % 5 === 4 ? 'UNVERIFIED' : 'VERIFIED',
        verifiedById: i % 5 === 4 ? null : staffIds.ORDER_MANAGER,
        verifiedAt: i % 5 === 4 ? null : new Date(),
      })
      .returning();
    await db.insert(customerAddresses).values({ customerId: cust.id, label: c.type === 'BUSINESS' ? 'Business premises' : 'Home', addressLine: c.area, district: c.district, latitude: c.lat.toFixed(6), longitude: c.lng.toFixed(6), isDefault: true });
    custUserIds.push(u.id);
  }

  const [momo] = await db.select().from(paymentMethods).where(eq(paymentMethods.code, 'MOBILE_MONEY'));
  const [cod] = await db.select().from(paymentMethods).where(eq(paymentMethods.code, 'CASH_ON_DELIVERY'));
  const [bank] = await db.select().from(paymentMethods).where(eq(paymentMethods.code, 'BANK_TRANSFER'));
  const om = await actorFor(db, staffIds.ORDER_MANAGER);
  const fin = await actorFor(db, staffIds.FINANCE_OFFICER);
  const disp = await actorFor(db, staffIds.DISPATCHER);
  const today = kigaliToday();
  const tomorrow = addDays(today, 1);

  async function place(ci: number, items: [string, number][], opts: { date?: string; win?: [string, string]; method?: number; instructions?: string } = {}) {
    const actor = await actorFor(db, custUserIds[ci]);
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
  const move = (id: number, ...steps: ('UNDER_REVIEW' | 'APPROVED' | 'PROCESSING' | 'READY_FOR_DISPATCH' | 'REJECTED' | 'CANCELLED')[]) =>
    db.transaction(async (tx) => {
      for (const s of steps) await transitionOrder(tx, om, id, s, s === 'REJECTED' || s === 'CANCELLED' ? 'Sample reason' : null, { removeFromGroup: removeOrderFromGroupHook });
    });
  const payFull = async (id: number, ref: string) => {
    const [o] = await db.select().from(orders).where(eq(orders.id, id));
    await db.transaction((tx) => recordStaffPayment(tx, fin, { orderId: id, amount: o.total, methodId: o.paymentMethodId, providerReference: ref }));
  };

  // ---- historical completed trip (for analytics & reports)
  const hist: number[] = [];
  for (const [ci, items] of [[0, [['SMP-R12', 6]]], [1, [['SMP-R50', 3], ['SMP-R12', 4]]], [2, [['SMP-R06', 2]]]] as const) {
    const o = await place(ci, items as unknown as [string, number][]);
    await move(o.id, 'APPROVED');
    await payFull(o.id, `MP-SAMPLE-H${o.id}`);
    await move(o.id, 'PROCESSING', 'READY_FOR_DISPATCH');
    hist.push(o.id);
  }
  const g = await db.transaction((tx) => createGroup(tx, disp, { orderIds: hist, source: 'SUGGESTED', acknowledgeWarnings: true }));
  const { delivery } = await db.transaction((tx) => planDelivery(tx, disp, { groupId: g.id, truckId: truckRows[0].id, driverId: driverIds[0], acknowledgeWarnings: true }));
  const drv = await actorFor(db, (await db.select().from(drivers).where(eq(drivers.id, driverIds[0])))[0].userId);
  await db.transaction((tx) => startTrip(tx, drv, delivery.id));
  const stops = await db.select().from(deliveryStops).where(eq(deliveryStops.deliveryId, delivery.id));
  for (const s of stops) {
    await db.transaction((tx) => completeStop(tx, drv, delivery.id, s.id, { outcome: 'DELIVERED', recipientName: 'Sample Recipient', customerConfirmed: true, notes: 'Delivered (dev sample)' }));
  }
  // Backdate the historical trip so charts have a trend (dev data only).
  for (const [i, id] of hist.entries()) {
    const when = daysAgo(6 - i * 2);
    await db.update(orders).set({ createdAt: when, deliveredAt: new Date(when.getTime() + 4 * 3600_000) }).where(eq(orders.id, id));
  }
  await db.update(deliveries).set({ plannedDate: addDays(today, -2), startedAt: daysAgo(2), completedAt: daysAgo(2) }).where(eq(deliveries.id, delivery.id));
  await db.update(deliveryStops).set({ completedAt: daysAgo(2) }).where(eq(deliveryStops.deliveryId, delivery.id));
  await db.update(payments).set({ verifiedAt: daysAgo(3), paidAt: daysAgo(3) }).where(sql`${payments.orderId} in (${sql.join(hist.map((h) => sql`${h}`), sql`, `)})`);
  await db.update(orderStatusHistory).set({ createdAt: daysAgo(3) }).where(sql`${orderStatusHistory.orderId} in (${sql.join(hist.map((h) => sql`${h}`), sql`, `)})`);
  await db.update(inventoryMovements).set({ createdAt: daysAgo(2) }).where(eq(inventoryMovements.movementType, 'DELIVERY'));

  // ---- today's operational picture
  // Kimihurura / Kacyiru / Nyarutarama cluster — ready, paid, same window → suggested group
  for (const [ci, items] of [[0, [['SMP-R12', 8]]], [1, [['SMP-R50', 4], ['SMP-R15', 6]]], [3, [['SMP-R50', 6]]], [2, [['SMP-R06', 1], ['SMP-R12', 1]]]] as const) {
    const o = await place(ci, items as unknown as [string, number][], { date: tomorrow, win: ['08:00', '12:00'] });
    await move(o.id, 'APPROVED');
    await payFull(o.id, `MP-SAMPLE-${o.id}`);
    await move(o.id, 'PROCESSING', 'READY_FOR_DISPATCH');
  }
  // Remera / Kisimenti cluster — cash on delivery (dispatchable unpaid)
  for (const [ci, items] of [[4, [['SMP-R15', 10], ['SMP-R12', 5]]], [5, [['SMP-R12', 2]]]] as const) {
    const o = await place(ci, items as unknown as [string, number][], { date: tomorrow, win: ['12:00', '15:00'], method: cod.id });
    await move(o.id, 'APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH');
  }
  // Kicukiro cluster — one ready, one still processing
  {
    const a = await place(6, [['SMP-R50', 5], ['SMP-R12', 10]], { date: tomorrow, win: ['08:00', '12:00'], method: bank.id });
    await move(a.id, 'APPROVED');
    await payFull(a.id, `BK-SAMPLE-${a.id}`);
    await move(a.id, 'PROCESSING', 'READY_FOR_DISPATCH');
    const b = await place(7, [['SMP-R50', 3]], { date: tomorrow, win: ['08:00', '12:00'], method: cod.id });
    await move(b.id, 'APPROVED', 'PROCESSING');
  }
  // Isolated single orders
  {
    const a = await place(9, [['SMP-R12', 3]], { date: tomorrow, win: ['15:00', '18:00'], method: cod.id, instructions: 'Gate is blue — call on arrival.' });
    await move(a.id, 'APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH');
    const b = await place(10, [['SMP-R06', 2]], { date: tomorrow, method: cod.id });
    await move(b.id, 'APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH');
  }
  // Orders needing staff attention
  await place(11, [['SMP-R15', 4]], { date: addDays(today, 2), win: ['08:00', '12:00'] }); // pending review
  const ur = await place(8, [['SMP-N12', 1]], { date: addDays(today, 2) });
  await move(ur.id, 'UNDER_REVIEW');
  const ap = await place(3, [['SMP-R12', 12]], { date: addDays(today, 2), win: ['12:00', '15:00'] });
  await move(ap.id, 'APPROVED'); // awaiting payment
  // Customer-declared mobile money payment awaiting finance verification
  {
    const cust = await actorFor(db, custUserIds[3]);
    const { submitCustomerPayment } = await import('../services/payments');
    const [o] = await db.select().from(orders).where(eq(orders.id, ap.id));
    await db.transaction((tx) => submitCustomerPayment(tx, cust, { orderId: ap.id, amount: (Number(o.total) / 2).toFixed(2), providerReference: `MP-SAMPLE-CUST-${ap.id}`, payerPhone: cust.user.phone }));
  }
  const rj = await place(11, [['SMP-R06', 1]]);
  await move(rj.id, 'REJECTED');

  const [{ n: invRows }] = await db.select({ n: sql<number>`count(*)::int` }).from(inventory);
  log(`Development sample data created (${CUSTOMERS.length} customers, ${productRows.length} products, ${invRows} stock rows, 4 trucks, 3 drivers).`);
  log(`Sample sign-ins (password "${DEV_PASSWORD}"): ${[...STAFF.map((s) => s.email), DRIVERS[0].email, 'customer1@jgo.test'].join(', ')}`);
}
