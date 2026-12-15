import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CUSTOMER_TYPES, LANGUAGES, looksLikeEmail, normalizePhone } from '@jgo/shared';
import { getDb } from '../db/client';
import { customerAddresses, customers, roles, sessions, users, verificationTokens } from '../db/schema';
import { config, isTest } from '../config';
import { badRequest, conflict, unauthorized } from '../lib/errors';
import { burnPasswordCheck, hashPassword, isStrongPassword, PASSWORD_RULES, randomToken, sha256, verifyPassword } from '../lib/crypto';
import { logger } from '../lib/logger';
import { optionalText, parse, phoneSchema } from '../lib/validate';
import { authOf, withTx } from '../http/util';
import { requireAuth, SESSION_COOKIE } from '../http/auth';
import { audit } from '../services/audit';
import { outboundMessages } from '../db/schema';
import { smsConfigured } from '../services/messaging';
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
    const email = input.email ?? phoneOnlyEmail(input.phone);
    const [user] = await tx
      .insert(users)
      .values({ email, phone: input.phone, fullName: input.fullName, passwordHash, roleId: role.id, preferredLanguage: input.language ?? 'rw' })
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
  const [u] = await getDb().select({ emailVerifiedAt: users.emailVerifiedAt, preferredLanguage: users.preferredLanguage }).from(users).where(eq(users.id, a.user.id));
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
  if (!smsConfigured()) return res.json({ ok: true, channel: 'SMS', smsAvailable: false });
  let devCode: string | undefined;
  if (active && user.phone) devCode = await issuePhoneCode(user.id, user.phone);
  res.json({ ok: true, channel: 'SMS', smsAvailable: true, devResetCode: config.DEV_EXPOSE_TOKENS ? devCode : undefined });
});

const phoneCodeHash = (phone: string, code: string) => sha256(`phone-reset:${phone}:${code}`);

/** Sends a 6-digit reset code by SMS (valid 15 minutes, single use). */
async function issuePhoneCode(userId: number, phone: string) {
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
  await db.insert(outboundMessages).values({
    channel: 'SMS',
    recipient: phone,
    subject: 'Password reset code',
    body: `Jibu Gas One: your password reset code is ${code}. It expires in 15 minutes. Never share this code.`,
    status: 'QUEUED',
    event: 'PHONE_RESET',
  });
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
