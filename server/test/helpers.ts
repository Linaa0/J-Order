import request from 'supertest';
import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import { getDb, initDb, runMigrations } from '../src/db/client';
import { ensureBootstrap } from '../src/db/bootstrap';
import { drivers, roles, users } from '../src/db/schema';
import { hashPassword } from '../src/lib/crypto';
import { createApp } from '../src/app';
import { addDays, kigaliToday } from '../src/lib/time';

export const PASSWORD = 'TestPassw0rd!';
export const TOMORROW = () => addDays(kigaliToday(), 1);
export const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

let app: Express;

export async function setupApp() {
  await initDb({ memory: true });
  await runMigrations();
  await ensureBootstrap();
  app = createApp();
  return app;
}

/** A cookie-keeping HTTP client that sends the CSRF header on every request. */
export function client() {
  const agent = request.agent(app);
  const h = { 'X-Requested-With': 'jgo-web' };
  return {
    get: (url: string) => agent.get(url).set(h),
    post: (url: string, body: unknown = {}) => agent.post(url).set(h).send(body as object),
    put: (url: string, body: unknown = {}) => agent.put(url).set(h).send(body as object),
    del: (url: string) => agent.delete(url).set(h),
    raw: agent,
  };
}

export type Client = ReturnType<typeof client>;

export async function createUser(roleCode: string, email: string, name = email.split('@')[0]) {
  const db = getDb();
  const [role] = await db.select().from(roles).where(eq(roles.code, roleCode));
  const [u] = await db.insert(users).values({ email, fullName: name, passwordHash: await hashPassword(PASSWORD), roleId: role.id }).returning();
  return u;
}

export async function createDriver(email: string, licence: string, phone: string) {
  const u = await createUser('DRIVER', email, `Driver ${licence}`);
  const [d] = await getDb().insert(drivers).values({ userId: u.id, licenseNumber: licence, phone, licenseExpiry: addDays(kigaliToday(), 365) }).returning();
  return d;
}

export async function login(email: string, password = PASSWORD): Promise<Client> {
  const c = client();
  const r = await c.post('/api/auth/login', { email, password });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status} ${JSON.stringify(r.body)}`);
  return c;
}

/** Super admin sets up depot, catalogue, stock and fleet through the API. */
export async function setupOperations() {
  await createUser('SUPER_ADMIN', 'admin@test.test', 'Admin');
  const admin = await login('admin@test.test');
  expect200(await admin.post('/api/admin/branches', { name: 'Test Depot', address: 'Gikondo', latitude: -1.9685, longitude: 30.076, isDefault: true, active: true }));
  const cat = expect200(await admin.post('/api/admin/products/categories', { name: 'Refills', sortOrder: 1, active: true })).body.category;
  const p12 = expect200(await admin.post('/api/admin/products', { sku: 'R12', name: '12 kg refill', categoryId: cat.id, cylinderSizeKg: '12', deliveryWeightKg: '27', unitPrice: '18500', status: 'ACTIVE', sortOrder: 1 })).body.product;
  const p50 = expect200(await admin.post('/api/admin/products', { sku: 'R50', name: '50 kg refill', categoryId: cat.id, cylinderSizeKg: '50', deliveryWeightKg: '95', unitPrice: '76000', status: 'ACTIVE', sortOrder: 2 })).body.product;
  const p6 = expect200(await admin.post('/api/admin/products', { sku: 'R06', name: '6 kg refill', categoryId: cat.id, cylinderSizeKg: '6', deliveryWeightKg: '14.5', unitPrice: '9500', status: 'ACTIVE', sortOrder: 0 })).body.product;
  await createUser('INVENTORY_MANAGER', 'inv@test.test', 'Inventory');
  const inv = await login('inv@test.test');
  for (const [p, q] of [[p12, 200], [p50, 40], [p6, 100]] as const) expect200(await inv.post('/api/admin/inventory/receive', { productId: p.id, quantity: q, supplierReference: 'GRN-T' }));
  const t2 = expect200(await admin.post('/api/admin/fleet/trucks', { code: 'TRK-2T', registrationNumber: 'RAA 001 A', capacityKg: 2000 })).body.truck;
  const t35 = expect200(await admin.post('/api/admin/fleet/trucks', { code: 'TRK-35T', registrationNumber: 'RAA 002 A', capacityKg: 3500 })).body.truck;
  const t45 = expect200(await admin.post('/api/admin/fleet/trucks', { code: 'TRK-45T', registrationNumber: 'RAA 003 A', capacityKg: 4500 })).body.truck;
  return { admin, products: { p12, p50, p6 }, trucks: { t2, t35, t45 } };
}

export function expect200<T extends { status: number; body: any }>(r: T): T {
  if (r.status < 200 || r.status >= 300) throw new Error(`Expected 2xx, got ${r.status}: ${JSON.stringify(r.body)}`);
  return r;
}

let customerSeq = 0;
export async function registerCustomer(lat: number, lng: number, opts: { business?: boolean; name?: string; language?: string } = {}) {
  customerSeq++;
  const c = client();
  const email = `cust${customerSeq}-${Date.now()}@test.test`;
  const r = await c.post('/api/auth/register', {
    customerType: opts.business ? 'BUSINESS' : 'INDIVIDUAL',
    fullName: opts.name ?? `Customer ${customerSeq}`,
    businessName: opts.business ? `${opts.name ?? 'Biz'} Ltd ${customerSeq}` : null,
    email,
    phone: `+25078${String(1000000 + customerSeq).slice(-7)}`,
    tin: opts.business ? `1${String(customerSeq).padStart(8, '0')}` : null,
    purchaseCode: opts.business ? `PC-${customerSeq}` : null,
    password: PASSWORD,
    language: opts.language ?? 'en',
    address: { label: 'Main', addressLine: `Street ${customerSeq}`, district: 'Gasabo', latitude: lat, longitude: lng },
  });
  expect200(r);
  const addr = expect200(await c.get('/api/customer/addresses')).body.addresses[0];
  return { client: c, email, addressId: addr.id as number };
}
