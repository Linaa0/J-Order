import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CUSTOMER_TYPES, LANGUAGES, looksLikeEmail, normalizePhone } from '@jgo/shared';
import { getDb } from '../db/client';
import { customerAddresses, customers, phoneVerifications, roles, sessions, users, verificationTokens } from '../db/schema';
import { config, isTest } from '../config';
import { AppError, badRequest, conflict, unauthorized } from '../lib/errors';
import { burnPasswordCheck, hashPassword, isStrongPassword, PASSWORD_RULES, randomToken, sha256, verifyPassword } from '../lib/crypto';
import { logger } from '../lib/logger';
import { optionalText, parse, phoneSchema } from '../lib/validate';
import { authOf, withTx } from '../http/util';
import { requireAuth, SESSION_COOKIE } from '../http/auth';
import { audit } from '../services/audit';
import { outboundMessages } from '../db/schema';
import { codeChannels, deliverCode } from '../services/messaging';
import crypto from 'node:crypto';

/** Customers who sign up with a phone number only get an undeliverable placeholder e-mail (RFC 2606 ".invalid"). */
const phoneOnlyEmail = (phone: string) => `${phone.replace(/\D/g, '')}@phone.invalid`;

/** Finds the account for an e-mail address or a phone number written in any common way. */
async function findUserByIdentifier(identifier: string) {
  const db = getDb();
  const id = identifier.trim();
  if (looksLikeEmail(id)) {
    const [u] = await db.select().from(users).where(sql`lower(${users.email}) = ${id.toLowerCase()}`);
    return u;
  }
  const phone = normalizePhone(id);
  if (!phone) return undefined;
  // Older records may hold the number as typed (e.g. 0788123456); compare digits too.
  const local = '0' + phone.slice(4);
  const [u] = await db
    .select()
    .from(users)
    .where(sql`${users.phone} = ${phone} or ${users.phone} = ${phone.slice(1)} or ${users.phone} = ${local}`);
  return u;
}


export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: isTest ? 10_000 : 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait a few minutes and try again.' } },
});

const passwordSchema = z.string().refine(isStrongPassword, PASSWORD_RULES);
const tinSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s/g, ''))
  .refine((v) => v === '' || /^\d{9}$/.test(v), 'A Rwandan TIN has 9 digits')
  .optional()
  .nullable()
  .transform((v) => v || null);

const registerSchema = z
  .object({
    customerType: z.enum(CUSTOMER_TYPES),
    fullName: z.string().trim().min(2).max(160),
    businessName: optionalText(200),
    email: z.string().trim().toLowerCase().email('Enter a valid email address').max(160).optional().nullable().or(z.literal('')).transform((v) => v || null),
    phone: phoneSchema,
    tin: tinSchema,
    language: z.enum(LANGUAGES).optional(),
    purchaseCode: optionalText(50),
    password: passwordSchema,
    /** Proof from /verify-phone/check; required when phone verification is on. */
    phoneVerificationToken: z.string().trim().max(100).optional().nullable(),
    address: z
      .object({
        label: z.string().trim().min(1).max(60),
        addressLine: z.string().trim().min(3).max(300),
        district: optionalText(80),
        sector: optionalText(80),
        landmark: optionalText(300),
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      })
      .optional()
      .nullable(),
  })
  .refine((v) => v.customerType !== 'BUSINESS' || !!v.businessName, { message: 'Business name is required', path: ['businessName'] })
  .refine((v) => v.customerType !== 'BUSINESS' || !!v.tin, { message: 'TIN is required for business accounts', path: ['tin'] });

function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/',
    maxAge: config.SESSION_TTL_HOURS * 3600_000,
  });
}

async function createSession(userId: number, ip: string | undefined, ua: string | undefined) {
  const token = randomToken(32);
  await getDb()
    .insert(sessions)
    .values({ id: sha256(token), userId, expiresAt: new Date(Date.now() + config.SESSION_TTL_HOURS * 3600_000), ip: ip ?? null, userAgent: ua?.slice(0, 300) ?? null });
  return token;
}

/** Issues a single-use token. Without an e-mail provider the link is logged (and returned in dev when DEV_EXPOSE_TOKENS=true). */
async function issueToken(userId: number, email: string, purpose: 'EMAIL_VERIFY' | 'PASSWORD_RESET') {
  const token = randomToken(24);
  const ttl = purpose === 'PASSWORD_RESET' ? 30 * 60_000 : 48 * 3600_000;
  const db = getDb();
  await db
    .update(verificationTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(verificationTokens.userId, userId), eq(verificationTokens.purpose, purpose), isNull(verificationTokens.usedAt)));
  await db.insert(verificationTokens).values({ userId, purpose, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttl) });
  const path = purpose === 'PASSWORD_RESET' ? '/reset-password' : '/verify-email';
  const link = `${config.APP_ORIGIN}${path}?token=${token}`;
  await db.insert(outboundMessages).values({
    channel: 'EMAIL',
    recipient: email,
    subject: purpose === 'PASSWORD_RESET' ? 'Reset your Jibu Gas One password' : 'Verify your Jibu Gas One account',
    body:
      purpose === 'PASSWORD_RESET'
        ? `We received a request to reset your password.

Open this link within 30 minutes to choose a new password:
${link}

If you did not ask for this, you can ignore this e-mail — your password will not change.`
        : `Welcome! Please confirm your e-mail address by opening this link:
${link}

The link is valid for 48 hours.`,
    status: config.EMAIL_PROVIDER !== 'none' && config.SMTP_URL ? 'QUEUED' : 'NOT_CONFIGURED',
    event: purpose,
  });
  if (!(config.EMAIL_PROVIDER !== 'none' && config.SMTP_URL)) logger.info({ purpose, email }, `E-mail provider not configured. ${purpose} link: ${link}`);
  return config.DEV_EXPOSE_TOKENS ? link : undefined;
}

/* ------------------------------------------------ phone verification (sign-up) */

/** Whether new accounts must prove the phone number with a code. */
export function phoneVerificationRequired() {
  if (config.PHONE_VERIFICATION === 'off') return false;
  if (config.PHONE_VERIFICATION === 'required') return true;
  return codeChannels().length > 0;
}

const CODE_TTL_MIN = 10;
const RESEND_SECONDS = 60;
const MAX_CODES_PER_PHONE_HOUR = 5;
const MAX_CODES_PER_IP_HOUR = 15;
const MAX_ATTEMPTS = 5;
const PROOF_TTL_MIN = 30;

const signupCodeHash = (id: number, phone: string, code: string) => sha256(`signup:${id}:${phone}:${code}`);

const CODE_TEXT: Record<string, (code: string) => string> = {
  en: (c) => `Jibu Gas One: your verification code is ${c}. It expires in ${CODE_TTL_MIN} minutes. Never share it with anyone.`,
  rw: (c) => `Jibu Gas One: kode yawe yo kwemeza ni ${c}. Izarangira mu minota ${CODE_TTL_MIN}. Ntuzayibwire undi muntu.`,
  fr: (c) => `Jibu Gas One : votre code de vérification est ${c}. Il expire dans ${CODE_TTL_MIN} minutes. Ne le partagez avec personne.`,
  sw: (c) => `Jibu Gas One: msimbo wako wa uthibitisho ni ${c}. Unaisha baada ya dakika ${CODE_TTL_MIN}. Usimpe mtu yeyote.`,
};

const tooMany = (message: string, retryAfter?: number) => new AppError(429, 'TOO_MANY_CODES', message, retryAfter ? { retryAfter } : undefined);

/** What the sign-up screen needs to know before it starts. */
authRouter.get('/signup-options', (_req, res) => {
  res.json({ phoneVerification: phoneVerificationRequired(), channels: codeChannels() });
});

/** Sends a 6-digit code to a phone number that is not registered yet. WhatsApp first, then SMS. */
authRouter.post('/verify-phone/send', authLimiter, async (req, res) => {
  const input = parse(z.object({ phone: phoneSchema, channel: z.enum(['WHATSAPP', 'SMS']).optional(), language: z.enum(LANGUAGES).optional() }), req.body);
  const db = getDb();
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.phone, input.phone));
  if (taken) throw conflict('An account with this phone number already exists. Try signing in or resetting your password.', 'DUPLICATE_PHONE');

  const hourAgo = new Date(Date.now() - 3600_000);
  const recent = await db
    .select({ createdAt: phoneVerifications.createdAt })
    .from(phoneVerifications)
    .where(and(eq(phoneVerifications.phone, input.phone), gt(phoneVerifications.createdAt, hourAgo)))
    .orderBy(sql`${phoneVerifications.createdAt} desc`);
  if (recent[0]) {
    const wait = Math.ceil(RESEND_SECONDS - (Date.now() - recent[0].createdAt.getTime()) / 1000);
    if (wait > 0) throw tooMany(`Please wait ${wait} seconds before asking for a new code.`, wait);
  }
  if (recent.length >= MAX_CODES_PER_PHONE_HOUR) throw tooMany('Too many codes were sent to this number. Please try again in an hour.');
  if (req.ip) {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(phoneVerifications)
      .where(and(eq(phoneVerifications.ip, req.ip), gt(phoneVerifications.createdAt, hourAgo)));
    if (n >= MAX_CODES_PER_IP_HOUR) throw tooMany('Too many codes were requested. Please try again in an hour.');
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const [row] = await db
    .insert(phoneVerifications)
    .values({ phone: input.phone, purpose: 'SIGNUP', codeHash: randomToken(24), channel: 'SMS', expiresAt: new Date(Date.now() + CODE_TTL_MIN * 60_000), ip: req.ip ?? null })
    .returning({ id: phoneVerifications.id });
  let channel;
  try {
    channel = await deliverCode(input.phone, code, (CODE_TEXT[input.language ?? 'rw'] ?? CODE_TEXT.en)(code), input.channel);
  } catch (e) {
    await db.delete(phoneVerifications).where(eq(phoneVerifications.id, row.id));
    const none = e instanceof Error && e.message === 'NO_CODE_CHANNEL';
    throw new AppError(
      503,
      none ? 'VERIFICATION_UNAVAILABLE' : 'CODE_NOT_DELIVERED',
      none ? 'Phone verification is not available right now. Please contact the company.' : 'We could not send the code. Check the number and try again.',
    );
  }
  await db.update(phoneVerifications).set({ codeHash: signupCodeHash(row.id, input.phone, code), channel }).where(eq(phoneVerifications.id, row.id));
  res.json({
    ok: true,
    channel,
    expiresInMinutes: CODE_TTL_MIN,
    resendInSeconds: RESEND_SECONDS,
    devCode: config.DEV_EXPOSE_TOKENS ? code : undefined,
  });
});

/** Checks the code. A correct code returns a one-time proof that /register accepts. */
authRouter.post('/verify-phone/check', authLimiter, async (req, res) => {
  const input = parse(z.object({ phone: phoneSchema, code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body);
  const db = getDb();
  const [row] = await db
    .select()
    .from(phoneVerifications)
    .where(and(eq(phoneVerifications.phone, input.phone), eq(phoneVerifications.purpose, 'SIGNUP'), isNull(phoneVerifications.verifiedAt)))
    .orderBy(sql`${phoneVerifications.createdAt} desc`)
    .limit(1);
  if (!row || row.expiresAt < new Date()) throw badRequest('This code has expired. Ask for a new one.', undefined, 'CODE_EXPIRED');
  if (row.attempts >= MAX_ATTEMPTS) throw badRequest('Too many wrong codes. Ask for a new one.', undefined, 'CODE_EXPIRED');
  const ok = crypto.timingSafeEqual(Buffer.from(signupCodeHash(row.id, input.phone, input.code)), Buffer.from(row.codeHash.padEnd(64).slice(0, 64)));
  if (!ok) {
    await db.update(phoneVerifications).set({ attempts: row.attempts + 1 }).where(eq(phoneVerifications.id, row.id));
    throw badRequest('That code is not correct.', { attemptsLeft: MAX_ATTEMPTS - row.attempts - 1 }, 'BAD_CODE');
  }
  const proof = randomToken(32);
  await db.update(phoneVerifications).set({ verifiedAt: new Date(), proofHash: sha256(proof) }).where(eq(phoneVerifications.id, row.id));
  res.json({ ok: true, verificationToken: proof });
});

authRouter.post('/register', authLimiter, async (req, res) => {
  const input = parse(registerSchema, req.body);
  const passwordHash = await hashPassword(input.password);
  const result = await withTx(async (tx) => {
    const [role] = await tx.select().from(roles).where(eq(roles.code, 'CUSTOMER'));
    if (!role) throw new Error('Customer role missing — run db:bootstrap');
    if (input.email) {
      const [existing] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${input.email}`);
      if (existing) throw conflict('An account with this email already exists. Try signing in or resetting your password.', 'DUPLICATE_EMAIL');
    }
    const [phoneTaken] = await tx.select({ id: users.id }).from(users).where(eq(users.phone, input.phone));
    if (phoneTaken) throw conflict('An account with this phone number already exists. Try signing in or resetting your password.', 'DUPLICATE_PHONE');
    let phoneVerifiedAt: Date | null = null;
    if (input.phoneVerificationToken) {
      // Single use: the proof is consumed together with the account creation.
      const [proof] = await tx
        .update(phoneVerifications)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(phoneVerifications.proofHash, sha256(input.phoneVerificationToken)),
            eq(phoneVerifications.phone, input.phone),
            isNull(phoneVerifications.consumedAt),
            gt(phoneVerifications.verifiedAt, new Date(Date.now() - PROOF_TTL_MIN * 60_000)),
          ),
        )
        .returning({ verifiedAt: phoneVerifications.verifiedAt });
      if (!proof) throw badRequest('Your phone confirmation has expired. Please confirm your number again.', undefined, 'PHONE_NOT_VERIFIED');
      phoneVerifiedAt = proof.verifiedAt;
    } else if (phoneVerificationRequired()) {
      throw badRequest('Please confirm your phone number with the code we send you.', undefined, 'PHONE_NOT_VERIFIED');
    }
    const email = input.email ?? phoneOnlyEmail(input.phone);
    const [user] = await tx
      .insert(users)
      .values({ email, phone: input.phone, phoneVerifiedAt, fullName: input.fullName, passwordHash, roleId: role.id, preferredLanguage: input.language ?? 'rw' })
      .returning();
    const [customer] = await tx
      .insert(customers)
      .values({
        userId: user.id,
        customerType: input.customerType,
        displayName: input.customerType === 'BUSINESS' ? input.businessName! : input.fullName,
        contactPerson: input.customerType === 'BUSINESS' ? input.fullName : null,
        phone: input.phone,
        email,
        tin: input.tin,
        purchaseCode: input.purchaseCode,
      })
      .returning();
    if (input.address) {
      await tx.insert(customerAddresses).values({
        customerId: customer.id,
        label: input.address.label,
        addressLine: input.address.addressLine,
        district: input.address.district,
        sector: input.address.sector,
        landmark: input.address.landmark,
        latitude: input.address.latitude.toFixed(6),
        longitude: input.address.longitude.toFixed(6),
        isDefault: true,
      });
    }
    await audit(tx, null, { action: 'customer.register', entityType: 'customer', entityId: customer.id, summary: `New ${input.customerType.toLowerCase()} customer registered: ${customer.displayName}` }, req.ip);
    return { user, customer };
  });
  const devLink = input.email ? await issueToken(result.user.id, result.user.email, 'EMAIL_VERIFY') : undefined;
  const token = await createSession(result.user.id, req.ip, req.get('user-agent'));
  setSessionCookie(res, token);
  res.status(201).json({ ok: true, devVerificationLink: devLink });
});

/** Sign in with an e-mail address or a phone number (`identifier`; `email` is accepted for older clients). */
const loginSchema = z
  .object({ identifier: z.string().trim().min(3).max(160).optional(), email: z.string().trim().min(3).max(160).optional(), password: z.string().min(1).max(200) })
  .refine((v) => !!(v.identifier || v.email), { message: 'Enter your phone number or e-mail address', path: ['identifier'] });

authRouter.post('/login', authLimiter, async (req, res) => {
  const input = parse(loginSchema, req.body);
  const password = input.password;
  const db = getDb();
  const user = await findUserByIdentifier((input.identifier || input.email)!);
  if (!user) {
    await burnPasswordCheck(password);
    throw unauthorized('Incorrect phone number, e-mail or password.', 'BAD_CREDENTIALS');
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw unauthorized('This account is temporarily locked after several failed attempts. Try again in 15 minutes or reset your password.', 'LOCKED');
  }
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    const failed = user.failedLoginCount + 1;
    await db
      .update(users)
      .set({ failedLoginCount: failed, lockedUntil: failed >= 5 ? new Date(Date.now() + 15 * 60_000) : null })
      .where(eq(users.id, user.id));
    throw unauthorized('Incorrect phone number, e-mail or password.', 'BAD_CREDENTIALS');
  }
  if (user.status !== 'ACTIVE') throw unauthorized('This account has been suspended. Contact the company for help.', 'SUSPENDED');
  await db.update(users).set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, user.id));
  const token = await createSession(user.id, req.ip, req.get('user-agent'));
  setSessionCookie(res, token);
  await audit(db, null, { action: 'auth.login', entityType: 'user', entityId: user.id, summary: `${user.fullName} signed in` }, req.ip);
  res.json({ ok: true });
});

authRouter.post('/logout', async (req, res) => {
  if (req.auth) await getDb().update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, req.auth.sessionId));
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

authRouter.get('/me', async (req, res) => {
  if (!req.auth) return res.json({ user: null });
  const a = req.auth;
  const [u] = await getDb().select({ emailVerifiedAt: users.emailVerifiedAt, phoneVerifiedAt: users.phoneVerifiedAt, preferredLanguage: users.preferredLanguage }).from(users).where(eq(users.id, a.user.id));
  let customer = null;
  if (a.customerId) {
    const [c] = await getDb().select().from(customers).where(eq(customers.id, a.customerId));
    customer = c ? { id: c.id, displayName: c.displayName, customerType: c.customerType, verificationStatus: c.verificationStatus } : null;
  }
  res.json({
    user: {
      ...a.user,
      emailVerified: !!u?.emailVerifiedAt,
      hasEmail: !/\.invalid$/i.test(a.user.email),
      phoneVerified: !!u?.phoneVerifiedAt,
      language: u?.preferredLanguage ?? 'rw',
      permissions: [...a.permissions],
      customerId: a.customerId,
      driverId: a.driverId,
      customer,
    },
  });
});

authRouter.post('/verify-email/request', requireAuth, authLimiter, async (req, res) => {
  const a = authOf(req);
  const link = await issueToken(a.user.id, a.user.email, 'EMAIL_VERIFY');
  res.json({ ok: true, devVerificationLink: link });
});

authRouter.post('/verify-email/confirm', authLimiter, async (req, res) => {
  const { token } = parse(z.object({ token: z.string().min(10).max(200) }), req.body);
  await withTx(async (tx) => {
    const [t] = await tx
      .select()
      .from(verificationTokens)
      .where(and(eq(verificationTokens.tokenHash, sha256(token)), eq(verificationTokens.purpose, 'EMAIL_VERIFY'), isNull(verificationTokens.usedAt), gt(verificationTokens.expiresAt, new Date())));
    if (!t) throw badRequest('This verification link is invalid or has expired.');
    await tx.update(verificationTokens).set({ usedAt: new Date() }).where(eq(verificationTokens.id, t.id));
    await tx.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, t.userId));
    await audit(tx, null, { action: 'auth.email_verified', entityType: 'user', entityId: t.userId, summary: 'E-mail address verified' });
  });
  res.json({ ok: true });
});

/**
 * Password reset. With an e-mail address a reset link is e-mailed; with a phone
 * number a 6-digit code is sent by SMS. The response never reveals whether an
 * account exists. `channel` tells the client which screen to show next;
 * `smsAvailable: false` means the company must reset the password (no SMS provider).
 */
authRouter.post('/forgot-password', authLimiter, async (req, res) => {
  const body = parse(z.object({ identifier: z.string().trim().min(3).max(160).optional(), email: z.string().trim().min(3).max(160).optional() }), req.body);
  const identifier = (body.identifier || body.email || '').trim();
  if (!identifier) throw badRequest('Enter your phone number or e-mail address.');
  const byEmail = looksLikeEmail(identifier);
  if (!byEmail && !normalizePhone(identifier)) throw badRequest('Enter a valid phone number, e.g. 0788 123 456', undefined, 'VALIDATION');
  const user = await findUserByIdentifier(identifier);
  const active = user && user.status === 'ACTIVE';
  if (byEmail) {
    let devLink: string | undefined;
    if (active && !/\.invalid$/i.test(user.email)) devLink = await issueToken(user.id, user.email, 'PASSWORD_RESET');
    return res.json({ ok: true, channel: 'EMAIL', devResetLink: devLink });
  }
  if (!codeChannels().length && !config.DEV_EXPOSE_TOKENS) return res.json({ ok: true, channel: 'SMS', smsAvailable: false });
  let devCode: string | undefined;
  if (active && user.phone) devCode = await issuePhoneCode(user.id, user.phone, user.preferredLanguage);
  res.json({ ok: true, channel: 'SMS', smsAvailable: true, devResetCode: config.DEV_EXPOSE_TOKENS ? devCode : undefined });
});

const phoneCodeHash = (phone: string, code: string) => sha256(`phone-reset:${phone}:${code}`);

/** Sends a 6-digit reset code by WhatsApp or SMS (valid 15 minutes, single use). */
async function issuePhoneCode(userId: number, phone: string, language = 'rw') {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const db = getDb();
  await db
    .update(verificationTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(verificationTokens.userId, userId), eq(verificationTokens.purpose, 'PHONE_RESET'), isNull(verificationTokens.usedAt)));
  const [row] = await db
    .insert(verificationTokens)
    .values({ userId, purpose: 'PHONE_RESET', tokenHash: randomToken(24), expiresAt: new Date(Date.now() + 15 * 60_000) })
    .returning({ id: verificationTokens.id });
  // The stored hash binds the code to this phone number and this token row.
  await db.update(verificationTokens).set({ tokenHash: phoneCodeHash(`${phone}#${row.id}`, code) }).where(eq(verificationTokens.id, row.id));
  const text: Record<string, string> = {
    en: `Jibu Gas One: your password reset code is ${code}. It expires in 15 minutes. Never share this code.`,
    rw: `Jibu Gas One: kode yo guhindura ijambobanga ni ${code}. Izarangira mu minota 15. Ntuzayibwire undi muntu.`,
    fr: `Jibu Gas One : votre code de réinitialisation est ${code}. Il expire dans 15 minutes. Ne le partagez avec personne.`,
    sw: `Jibu Gas One: msimbo wako wa kubadilisha nenosiri ni ${code}. Unaisha baada ya dakika 15. Usimpe mtu yeyote.`,
  };
  // Never reveal to the caller whether delivery worked (it would reveal that the account exists).
  await deliverCode(phone, code, text[language] ?? text.en).catch((e) => logger.warn({ err: String(e) }, 'Reset code not delivered'));
  return code;
}

authRouter.post('/reset-password/phone', authLimiter, async (req, res) => {
  const input = parse(z.object({ phone: phoneSchema, code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'), password: passwordSchema }), req.body);
  const hash = await hashPassword(input.password);
  await withTx(async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.phone, input.phone));
    const open = u
      ? await tx
          .select()
          .from(verificationTokens)
          .where(and(eq(verificationTokens.userId, u.id), eq(verificationTokens.purpose, 'PHONE_RESET'), isNull(verificationTokens.usedAt), gt(verificationTokens.expiresAt, new Date())))
      : [];
    const t = open.find((row) => row.tokenHash === phoneCodeHash(`${input.phone}#${row.id}`, input.code));
    if (!u || !t) throw badRequest('This code is wrong or has expired. Request a new one.', undefined, 'BAD_CODE');
    await tx.update(verificationTokens).set({ usedAt: new Date() }).where(eq(verificationTokens.id, t.id));
    await tx.update(users).set({ passwordHash: hash, failedLoginCount: 0, lockedUntil: null, mustChangePassword: false, updatedAt: new Date() }).where(eq(users.id, u.id));
    await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, u.id), isNull(sessions.revokedAt)));
    await audit(tx, null, { action: 'auth.password_reset', entityType: 'user', entityId: u.id, summary: 'Password reset with an SMS code' });
  });
  res.json({ ok: true });
});

/** Saves the signed-in user's language choice. */
authRouter.put('/language', requireAuth, async (req, res) => {
  const { language } = parse(z.object({ language: z.enum(LANGUAGES) }), req.body);
  await getDb().update(users).set({ preferredLanguage: language }).where(eq(users.id, authOf(req).user.id));
  res.json({ ok: true });
});

authRouter.post('/reset-password', authLimiter, async (req, res) => {
  const { token, password } = parse(z.object({ token: z.string().min(10).max(200), password: passwordSchema }), req.body);
  const hash = await hashPassword(password);
  await withTx(async (tx) => {
    const [t] = await tx
      .select()
      .from(verificationTokens)
      .where(and(eq(verificationTokens.tokenHash, sha256(token)), eq(verificationTokens.purpose, 'PASSWORD_RESET'), isNull(verificationTokens.usedAt), gt(verificationTokens.expiresAt, new Date())));
    if (!t) throw badRequest('This reset link is invalid or has expired. Request a new one.');
    await tx.update(verificationTokens).set({ usedAt: new Date() }).where(eq(verificationTokens.id, t.id));
    await tx.update(users).set({ passwordHash: hash, failedLoginCount: 0, lockedUntil: null, mustChangePassword: false, updatedAt: new Date() }).where(eq(users.id, t.userId));
    // Sign out every existing session for this account.
    await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, t.userId), isNull(sessions.revokedAt)));
    await audit(tx, null, { action: 'auth.password_reset', entityType: 'user', entityId: t.userId, summary: 'Password reset via e-mail link' });
  });
  res.json({ ok: true });
});

authRouter.post('/change-password', requireAuth, authLimiter, async (req, res) => {
  const a = authOf(req);
  const { currentPassword, newPassword } = parse(z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema }), req.body);
  const [u] = await getDb().select().from(users).where(eq(users.id, a.user.id));
  if (!(await verifyPassword(currentPassword, u.passwordHash))) throw badRequest('Your current password is incorrect.');
  const hash = await hashPassword(newPassword);
  await withTx(async (tx) => {
    await tx.update(users).set({ passwordHash: hash, mustChangePassword: false, updatedAt: new Date() }).where(eq(users.id, a.user.id));
    await tx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, a.user.id), isNull(sessions.revokedAt), sql`${sessions.id} <> ${a.sessionId}`));
    await audit(tx, a, { action: 'auth.password_change', entityType: 'user', entityId: a.user.id, summary: 'Password changed' });
  });
  res.json({ ok: true });
});
