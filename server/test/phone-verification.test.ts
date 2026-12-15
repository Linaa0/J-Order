/**
 * Sign-up phone verification: a 6-digit code is sent (WhatsApp first, SMS as
 * fallback) and the account can only be created with the proof of a correct code.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { config } from '../src/config';
import { getDb } from '../src/db/client';
import { users } from '../src/db/schema';
import { client, expect200, setupApp, PASSWORD } from './helpers';

const cfg = config as Record<string, unknown>;
const saved = { ...cfg };

const signup = (phone: string, extra: Record<string, unknown> = {}) =>
  client().post('/api/auth/register', { customerType: 'INDIVIDUAL', fullName: 'Verified Person', phone, password: PASSWORD, language: 'rw', ...extra });

describe('Phone verification at sign-up', () => {
  const sent: { url: string; body: any }[] = [];
  beforeAll(async () => {
    await setupApp();
    // WhatsApp Cloud API configured; the network call is captured instead of sent.
    Object.assign(cfg, { WHATSAPP_PROVIDER: 'meta', WHATSAPP_TOKEN: 'test-token', WHATSAPP_PHONE_NUMBER_ID: '12345', PHONE_VERIFICATION: 'auto' });
    vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
      sent.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 });
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    Object.assign(cfg, saved);
  });

  const lastCode = () => sent.at(-1)!.body.template.components[0].parameters[0].text as string;

  it('tells the sign-up screen that verification is on, WhatsApp first', async () => {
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

    const created = await signup('0788400001', { phoneVerificationToken: ok.verificationToken, email: 'verified.person@example.com' });
    expect(created.status).toBe(201);
    const [u] = await getDb().select().from(users).where(eq(users.phone, '+250788400001'));
    expect(u.phoneVerifiedAt).toBeTruthy();

    const again = await signup('0788400001', { phoneVerificationToken: ok.verificationToken });
    expect(again.status).toBe(409);
  });

  it('will not send a code to a number that already has an account', async () => {
    const r = await client().post('/api/auth/verify-phone/send', { phone: '0788400001' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('DUPLICATE_PHONE');
  });

  it('locks a code after five wrong tries', async () => {
    expect200(await client().post('/api/auth/verify-phone/send', { phone: '0788400003' }));
    const code = lastCode();
    const bad = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await client().post('/api/auth/verify-phone/check', { phone: '0788400003', code: bad });
    const r = await client().post('/api/auth/verify-phone/check', { phone: '0788400003', code });
    expect(r.body.error.code).toBe('CODE_EXPIRED');
  });

  it('falls back to SMS when WhatsApp fails', async () => {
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
