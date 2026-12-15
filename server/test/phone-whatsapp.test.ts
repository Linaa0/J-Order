/**
 * Phone-number sign-in, phone-only registration, language preference and the
 * WhatsApp order flow (sent on WhatsApp + customer confirmation in the history).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb } from '../src/db/client';
import { orders, users } from '../src/db/schema';
import { client, expect200, registerCustomer, setupApp, setupOperations, PASSWORD } from './helpers';

describe('Phone sign-in and WhatsApp ordering', () => {
  let ops: Awaited<ReturnType<typeof setupOperations>>;
  beforeAll(async () => {
    await setupApp();
    ops = await setupOperations();
  });

  it('registers with a phone number only (no e-mail) and stores it in +250 form', async () => {
    const c = client();
    const r = await c.post('/api/auth/register', {
      customerType: 'INDIVIDUAL',
      fullName: 'Phone Only',
      phone: '0788 555 111',
      password: PASSWORD,
      language: 'sw',
    });
    expect(r.status).toBe(201);
    const me = expect200(await c.get('/api/auth/me')).body.user;
    expect(me.phone).toBe('+250788555111');
    expect(me.hasEmail).toBe(false);
    expect(me.language).toBe('sw');
  });

  it('signs in with the phone number written in different ways', async () => {
    for (const id of ['0788555111', '+250 788 555 111', '788555111', '250788555111']) {
      const r = await client().post('/api/auth/login', { identifier: id, password: PASSWORD });
      expect(r.status, id).toBe(200);
    }
    const bad = await client().post('/api/auth/login', { identifier: '0788555111', password: 'wrong-password1' });
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('BAD_CREDENTIALS');
  });

  it('rejects a second account with the same phone number', async () => {
    const r = await client().post('/api/auth/register', { customerType: 'INDIVIDUAL', fullName: 'Copy Cat', phone: '+250788555111', password: PASSWORD });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('DUPLICATE_PHONE');
  });

  it('still signs in with e-mail, and phone-only users can add an e-mail later', async () => {
    const c = client();
    expect200(await c.post('/api/auth/login', { identifier: '0788555111', password: PASSWORD }));
    expect200(await c.put('/api/customer/profile', { displayName: 'Phone Only', phone: '0788555111', email: 'phone.only@test.test' }));
    expect200(await client().post('/api/auth/login', { identifier: 'phone.only@test.test', password: PASSWORD }));
    expect200(await client().post('/api/auth/login', { email: 'phone.only@test.test', password: PASSWORD })); // older clients
  });

  it('saves the language choice', async () => {
    const c = client();
    expect200(await c.post('/api/auth/login', { identifier: '0788555111', password: PASSWORD }));
    expect200(await c.put('/api/auth/language', { language: 'fr' }));
    expect(expect200(await c.get('/api/auth/me')).body.user.language).toBe('fr');
    expect((await c.put('/api/auth/language', { language: 'de' })).status).toBe(400);
  });

  it('password reset by phone without an SMS provider tells the client to use WhatsApp', async () => {
    const r = expect200(await client().post('/api/auth/forgot-password', { identifier: '0788555111' }));
    expect(r.body).toMatchObject({ channel: 'SMS', smsAvailable: false });
  });

  it('records an order as sent on WhatsApp once, in the shared history', async () => {
    const c = client();
    expect200(await c.post('/api/auth/login', { identifier: '0788555111', password: PASSWORD }));
    const methods = expect200(await c.get('/api/public/payment-methods')).body.methods;
    const cash = methods.find((m: any) => m.payOnDelivery) ?? methods[0];
    const placed = await c.post('/api/customer/orders', {
      items: [{ productId: ops.products.p12.id, quantity: 1 }],
      newAddress: { label: 'Home', addressLine: 'KG 7 Ave 12', latitude: -1.95, longitude: 30.09, save: true },
      paymentMethodId: cash.id,
    });
    expect(placed.status).toBe(201);
    const id = placed.body.order.id;

    expect200(await c.post(`/api/customer/orders/${id}/whatsapp`));
    expect200(await c.post(`/api/customer/orders/${id}/whatsapp`)); // second tap is harmless
    const detail = expect200(await c.get(`/api/customer/orders/${id}`)).body.order;
    expect(detail.whatsappSentAt).toBeTruthy();
    expect(detail.statusHistory.filter((h: any) => h.field === 'WHATSAPP')).toHaveLength(1);

    // Confirming receipt is only possible once the order is delivered.
    const early = await c.post(`/api/customer/orders/${id}/confirm-delivery`);
    expect(early.status).toBe(422);
    await getDb().update(orders).set({ status: 'DELIVERED' }).where(eq(orders.id, id));
    expect200(await c.post(`/api/customer/orders/${id}/confirm-delivery`));
    const after = expect200(await c.get(`/api/customer/orders/${id}`)).body.order;
    expect(after.customerConfirmedDeliveryAt).toBeTruthy();
    expect(after.statusHistory.some((h: any) => h.field === 'CUSTOMER' && h.toValue === 'CONFIRMED_DELIVERY')).toBe(true);

    // Another customer cannot touch this order.
    const other = client();
    expect((await other.post('/api/auth/register', { customerType: 'INDIVIDUAL', fullName: 'Other', phone: '0788000999', password: PASSWORD })).status).toBe(201);
    expect((await other.post(`/api/customer/orders/${id}/whatsapp`)).status).toBe(404);
  });

  it('phone-only accounts get an undeliverable placeholder e-mail', async () => {
    const [u] = await getDb().select().from(users).where(eq(users.phone, '+250788000999'));
    expect(u.email).toMatch(/@phone\.invalid$/);
  });

  it('sends automatic notifications in each customer\'s own language', async () => {
    const check = async (language: string, expected: RegExp) => {
      const cust = await registerCustomer(-1.95, 30.09, { language });
      const methods = expect200(await cust.client.get('/api/public/payment-methods')).body.methods;
      const placed = await cust.client.post('/api/customer/orders', {
        items: [{ productId: ops.products.p12.id, quantity: 1 }],
        addressId: cust.addressId,
        paymentMethodId: (methods.find((m: any) => m.payOnDelivery) ?? methods[0]).id,
      });
      expect(placed.status).toBe(201);
      const list = expect200(await cust.client.get('/api/notifications')).body.rows;
      expect(list.some((n: any) => expected.test(n.title))).toBe(true);
    };
    await check('rw', /yakiriwe/);
    await check('fr', /reçue/);
    await check('sw', /imepokelewa/);
    await check('en', /received/i);
  });
});
