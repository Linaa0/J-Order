/**
 * Phone codes (sign-up confirmation and password reset, WhatsApp first and SMS
 * as fallback), WhatsApp ordering, images stored in the database, and the
 * daily job used on Vercel.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { config } from '../src/config';
import { getDb } from '../src/db/client';
import { orders, storedFiles, users } from '../src/db/schema';
import { client, expect200, login, PASSWORD, PNG_1PX, registerCustomer, setupApp, setupOperations, TOMORROW } from './helpers';

const cfg = config as Record<string, unknown>;
const saved = { ...cfg };

const signup = (phone: string, extra: Record<string, unknown> = {}) =>
  client().post('/api/auth/register', { customerType: 'INDIVIDUAL', fullName: 'Verified Person', phone, password: PASSWORD, language: 'rw', ...extra });

const sent: { url: string; body: any }[] = [];
const whatsappOk = async (url: string, init: { body: string }) => {
  sent.push({ url: String(url), body: JSON.parse(init.body) });
  return new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 });
};
const lastCode = () => sent.at(-1)!.body.template.components[0].parameters[0].text as string;

beforeAll(async () => {
  await setupApp();
});
afterAll(() => {
  vi.unstubAllGlobals();
  Object.assign(cfg, saved);
});

describe('Phone confirmation at sign-up', () => {
  beforeAll(() => {
    Object.assign(cfg, { WHATSAPP_PROVIDER: 'meta', WHATSAPP_TOKEN: 'test-token', WHATSAPP_PHONE_NUMBER_ID: '12345', PHONE_VERIFICATION: 'auto', DEV_EXPOSE_TOKENS: false });
    vi.stubGlobal('fetch', whatsappOk);
  });

  it('tells the sign-up screen that confirmation is on, WhatsApp first', async () => {
    const r = expect200(await client().get('/api/auth/signup-options')).body;
    expect(r).toEqual({ phoneVerification: true, channels: ['WHATSAPP'] });
  });

  it('refuses to create an account without a confirmed phone', async () => {
    const r = await signup('0788 400 001');
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('PHONE_NOT_VERIFIED');
  });

  it('sends the code on WhatsApp with the authentication template', async () => {
    const r = expect200(await client().post('/api/auth/verify-phone/send', { phone: '0788 400 001', language: 'rw' })).body;
    expect(r.channel).toBe('WHATSAPP');
    expect(r.devCode).toBeUndefined();
    const msg = sent.at(-1)!;
    expect(msg.url).toContain('/12345/messages');
    expect(msg.body).toMatchObject({ messaging_product: 'whatsapp', to: '250788400001', type: 'template', template: { name: 'verification_code' } });
    expect(lastCode()).toMatch(/^\d{6}$/);
  });

  it('asks to wait before a new code is sent', async () => {
    const r = await client().post('/api/auth/verify-phone/send', { phone: '0788400001' });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe('TOO_MANY_CODES');
    expect(r.body.error.message).toMatch(/^Please wait \d+ seconds before asking for a new code\.$/);
  });

  it('rejects a wrong code, accepts the right one, and the proof works once', async () => {
    const code = lastCode();
    const wrong = await client().post('/api/auth/verify-phone/check', { phone: '0788400001', code: code === '000000' ? '111111' : '000000' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('BAD_CODE');

    const ok = expect200(await client().post('/api/auth/verify-phone/check', { phone: '+250788400001', code })).body;
    expect(ok.verificationToken).toBeTruthy();

    // The proof belongs to this number only.
    const other = await signup('0788400002', { phoneVerificationToken: ok.verificationToken });
    expect(other.body.error?.code).toBe('PHONE_NOT_VERIFIED');

    const created = await signup('0788400001', { phoneVerificationToken: ok.verificationToken });
    expect(created.status).toBe(201);
    const [u] = await getDb().select().from(users).where(eq(users.phone, '+250788400001'));
    expect(u.phoneVerifiedAt).toBeTruthy();
    expect(u.language).toBe('rw');

    const again = await signup('0788400001', { phoneVerificationToken: ok.verificationToken });
    expect(again.status).toBe(409);
  });

  it('will not send a code to a number that already has an account', async () => {
    const r = await client().post('/api/auth/verify-phone/send', { phone: '0788400001' });
    expect(r.status).toBe(409);
  });

  it('locks a code after five wrong tries', async () => {
    expect200(await client().post('/api/auth/verify-phone/send', { phone: '0788400003' }));
    const code = lastCode();
    const bad = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await client().post('/api/auth/verify-phone/check', { phone: '0788400003', code: bad });
    const r = await client().post('/api/auth/verify-phone/check', { phone: '0788400003', code });
    expect(r.body.error.code).toBe('CODE_EXPIRED');
  });

  it('falls back to SMS when WhatsApp fails, in the chosen language', async () => {
    Object.assign(cfg, { SMS_PROVIDER: 'africastalking', AT_API_KEY: 'k', AT_USERNAME: 'sandbox' });
    vi.stubGlobal('fetch', async (url: string, init: { body: unknown }) => {
      if (String(url).includes('graph.facebook.com')) return new Response('{"error":{"message":"template missing"}}', { status: 400 });
      sent.push({ url: String(url), body: String(init.body) });
      return new Response(JSON.stringify({ SMSMessageData: { Recipients: [{ statusCode: 101, status: 'Success' }] } }), { status: 201 });
    });
    const r = expect200(await client().post('/api/auth/verify-phone/send', { phone: '0788400004', language: 'fr' })).body;
    expect(r.channel).toBe('SMS');
    expect(sent.at(-1)!.url).toContain('sandbox.africastalking.com');
    expect(new URLSearchParams(String(sent.at(-1)!.body)).get('message')).toContain('code de vérification');
  });

  it('turns off cleanly: without WhatsApp or SMS, sign-up works without a code', async () => {
    Object.assign(cfg, { WHATSAPP_PROVIDER: 'none', SMS_PROVIDER: 'none' });
    expect(expect200(await client().get('/api/auth/signup-options')).body.phoneVerification).toBe(false);
    expect((await signup('0788400005')).status).toBe(201);
  });
});

describe('Password reset with a phone code', () => {
  beforeAll(() => {
    Object.assign(cfg, { WHATSAPP_PROVIDER: 'meta', WHATSAPP_TOKEN: 'test-token', WHATSAPP_PHONE_NUMBER_ID: '12345', SMS_PROVIDER: 'none' });
    vi.stubGlobal('fetch', whatsappOk);
  });

  it('sends a code to a registered phone and changes the password with it', async () => {
    const before = sent.length;
    const r = expect200(await client().post('/api/auth/forgot-password', { identifier: '0788 400 005' })).body;
    expect(r).toMatchObject({ channel: 'PHONE', codesAvailable: true });
    expect(sent.length).toBe(before + 1);
    const code = lastCode();

    const wrong = await client().post('/api/auth/reset-password/phone', { phone: '0788400005', code: code === '000000' ? '111111' : '000000', password: 'NewPassw0rd!' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('BAD_CODE');

    expect200(await client().post('/api/auth/reset-password/phone', { phone: '0788400005', code, password: 'NewPassw0rd!' }));
    expect200(await client().post('/api/auth/login', { identifier: '0788400005', password: 'NewPassw0rd!' }));
    // The code works only once.
    const reuse = await client().post('/api/auth/reset-password/phone', { phone: '0788400005', code, password: 'OtherPassw0rd!' });
    expect(reuse.status).toBe(400);
  });

  it('answers the same for unknown numbers and sends nothing', async () => {
    const before = sent.length;
    const r = expect200(await client().post('/api/auth/forgot-password', { identifier: '0788 499 999' })).body;
    expect(r).toMatchObject({ channel: 'PHONE', codesAvailable: true });
    expect(sent.length).toBe(before);
  });

  it('says when no code service is set up', async () => {
    Object.assign(cfg, { WHATSAPP_PROVIDER: 'none' });
    const r = expect200(await client().post('/api/auth/forgot-password', { identifier: '0788 400 005' })).body;
    expect(r).toMatchObject({ channel: 'PHONE', codesAvailable: false });
  });
});

describe('WhatsApp ordering, images and the daily job', () => {
  it('records once that the customer sent an order on WhatsApp, visible to staff', async () => {
    const ops = await setupOperations();
    const c = await registerCustomer(-1.95, 30.09);
    const momoId = expect200(await c.client.get('/api/public/payment-methods')).body.methods.find((m: any) => m.code === 'MOBILE_MONEY').id;
    const order = expect200(
      await c.client.post('/api/customer/orders', { items: [{ productId: ops.products.p12.id, quantity: 1 }], addressId: c.addressId, paymentMethodId: momoId, preferredDate: TOMORROW() }),
    ).body.order;
    expect200(await c.client.post(`/api/customer/orders/${order.id}/whatsapp`));
    const [first] = await getDb().select().from(orders).where(eq(orders.id, order.id));
    expect(first.whatsappSentAt).toBeTruthy();
    expect200(await c.client.post(`/api/customer/orders/${order.id}/whatsapp`));
    const [second] = await getDb().select().from(orders).where(eq(orders.id, order.id));
    expect(second.whatsappSentAt!.getTime()).toBe(first.whatsappSentAt!.getTime());
    const staff = expect200(await ops.admin.get(`/api/admin/orders/${order.id}`)).body.order;
    expect(staff.whatsappSentAt).toBeTruthy();

    // Another customer cannot touch this order.
    const other = await registerCustomer(-1.95, 30.09);
    expect((await other.client.post(`/api/customer/orders/${order.id}/whatsapp`)).status).toBe(404);
  });

  it('keeps uploaded images in the database when UPLOAD_STORAGE=database', async () => {
    Object.assign(cfg, { UPLOAD_STORAGE: 'database' });
    const admin = await login('admin@test.test');
    const buf = Buffer.from(PNG_1PX.split(',')[1], 'base64');
    const products = expect200(await admin.get('/api/admin/products')).body.products;
    const up = await admin.raw.post(`/api/admin/products/${products[0].id}/image`).set('X-Requested-With', 'jgo-web').attach('image', buf, 'p.png');
    expect200(up);
    const path = up.body.imagePath as string;
    expect(path).toMatch(/^\/uploads\/products\/.+\.png$/);
    const [row] = await getDb().select().from(storedFiles).where(eq(storedFiles.path, path));
    expect(row.sizeBytes).toBe(buf.length);
    const img = await client().get(path);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    Object.assign(cfg, { UPLOAD_STORAGE: 'disk' });
  });

  it('runs the daily job only with the right secret', async () => {
    Object.assign(cfg, { CRON_SECRET: 'cron-secret' });
    expect((await client().get('/api/cron/daily')).status).toBe(401);
    expect((await client().get('/api/cron/daily').set('Authorization', 'Bearer wrong')).status).toBe(401);
    expect200(await client().get('/api/cron/daily').set('Authorization', 'Bearer cron-secret'));
  });
});
