import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CUSTOMER_TYPES } from '@jgo/shared';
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
    email: z.string().trim().toLowerCase().email('Enter a valid email address').max(160),
    phone: phoneSchema,
    tin: tinSchema,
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
    const [existing] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${input.email}`);
    if (existing) throw conflict('An account with this email already exists. Try signing in or resetting your password.', 'DUPLICATE');
    const [user] = await tx
      .insert(users)
      .values({ email: input.email, phone: input.phone, fullName: input.fullName, passwordHash, roleId: role.id })
      .returning();
    const [customer] = await tx
      .insert(customers)
      .values({
        userId: user.id,
        customerType: input.customerType,
        displayName: input.customerType === 'BUSINESS' ? input.businessName! : input.fullName,
        contactPerson: input.customerType === 'BUSINESS' ? input.fullName : null,
        phone: input.phone,
        email: input.email,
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
  const devLink = await issueToken(result.user.id, result.user.email, 'EMAIL_VERIFY');
  const token = await createSession(result.user.id, req.ip, req.get('user-agent'));
  setSessionCookie(res, token);
  res.status(201).json({ ok: true, devVerificationLink: devLink });
});

const loginSchema = z.object({ email: z.string().trim().toLowerCase().min(3).max(160), password: z.string().min(1).max(200) });

authRouter.post('/login', authLimiter, async (req, res) => {
  const { email, password } = parse(loginSchema, req.body);
  const db = getDb();
  const [user] = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`);
  if (!user) {
    await burnPasswordCheck(password);
    throw unauthorized('Incorrect email or password.');
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw unauthorized('This account is temporarily locked after several failed attempts. Try again in 15 minutes or reset your password.');
  }
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    const failed = user.failedLoginCount + 1;
    await db
      .update(users)
      .set({ failedLoginCount: failed, lockedUntil: failed >= 5 ? new Date(Date.now() + 15 * 60_000) : null })
      .where(eq(users.id, user.id));
    throw unauthorized('Incorrect email or password.');
  }
  if (user.status !== 'ACTIVE') throw unauthorized('This account has been suspended. Contact the company for help.');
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
  const [u] = await getDb().select({ emailVerifiedAt: users.emailVerifiedAt }).from(users).where(eq(users.id, a.user.id));
  let customer = null;
  if (a.customerId) {
    const [c] = await getDb().select().from(customers).where(eq(customers.id, a.customerId));
    customer = c ? { id: c.id, displayName: c.displayName, customerType: c.customerType, verificationStatus: c.verificationStatus } : null;
  }
  res.json({
    user: {
      ...a.user,
      emailVerified: !!u?.emailVerifiedAt,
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

authRouter.post('/forgot-password', authLimiter, async (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().toLowerCase().email() }), req.body);
  const [user] = await getDb().select().from(users).where(sql`lower(${users.email}) = ${email}`);
  let devLink: string | undefined;
  if (user && user.status === 'ACTIVE') devLink = await issueToken(user.id, user.email, 'PASSWORD_RESET');
  // Same response whether or not the account exists (prevents account enumeration).
  res.json({ ok: true, message: 'If an account exists for this email, a reset link has been sent.', devResetLink: devLink });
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
