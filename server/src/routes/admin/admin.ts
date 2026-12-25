import { Router } from 'express';
import multer from 'multer';
import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ALL_PERMISSIONS, NOTIFICATION_CHANNELS, NOTIFICATION_EVENTS, PAYMENT_METHOD_KINDS, PERMISSION_MODULES, STAFF_ROLES, type RoleCode, type SettingsKey } from '@jgo/shared';
import { getDb } from '../../db/client';
import {
  auditLogs,
  branches,
  notificationTemplates,
  outboundMessages,
  paymentMethods,
  permissions,
  rolePermissions,
  roles,
  sessions,
  users,
} from '../../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { hashPassword, isStrongPassword, PASSWORD_RULES } from '../../lib/crypto';
import { saveImage } from '../../lib/uploads';
import { config } from '../../config';
import { idParam, optionalText, paginationSchema, parse, phoneSchema } from '../../lib/validate';
import { authOf, withTx } from '../../http/util';
import { invalidatePermissionCache, requirePermission } from '../../http/auth';
import { audit } from '../../services/audit';
import { DEFAULT_TEMPLATES } from '../../services/notifications';
import { codeChannels, emailConfigured, retryFailed } from '../../services/messaging';
import { getSettings, SETTINGS_SCHEMAS, updateSetting } from '../../services/settings';

export const adminRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

/* ------------------------------------------------------------------ users */

adminRouter.get('/users', requirePermission('users.manage'), async (req, res) => {
  const p = parse(paginationSchema, req.query);
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const includeCustomers = req.query.includeCustomers === 'true';
  const conds = [];
  if (!includeCustomers) conds.push(eq(roles.isStaff, true));
  if (q) conds.push(or(ilike(users.fullName, `%${q}%`), ilike(users.email, `%${q}%`)));
  if (typeof req.query.role === 'string' && req.query.role) conds.push(eq(roles.code, req.query.role));
  const where = conds.length ? and(...conds) : undefined;
  const [{ n }] = await getDb().select({ n: sql<number>`count(*)::int` }).from(users).innerJoin(roles, eq(roles.id, users.roleId)).where(where);
  const rows = await getDb()
    .select({ u: users, roleCode: roles.code, roleName: roles.name })
    .from(users)
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(where)
    .orderBy(asc(users.fullName))
    .limit(p.pageSize)
    .offset((p.page - 1) * p.pageSize);
  res.json({
    total: Number(n),
    page: p.page,
    pageSize: p.pageSize,
    rows: rows.map((r) => ({ id: r.u.id, fullName: r.u.fullName, email: r.u.email, phone: r.u.phone, status: r.u.status, roleCode: r.roleCode, roleName: r.roleName, lastLoginAt: r.u.lastLoginAt, createdAt: r.u.createdAt, mustChangePassword: r.u.mustChangePassword })),
  });
});

const userSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().toLowerCase().email(),
  phone: phoneSchema.optional().nullable(),
  roleId: z.number().int().positive(),
  branchId: z.number().int().positive().optional().nullable(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).default('ACTIVE'),
});

async function assertAssignableRole(roleId: number) {
  const [r] = await getDb().select().from(roles).where(eq(roles.id, roleId));
  if (!r) throw badRequest('Unknown role.');
  if (r.code === 'CUSTOMER') throw badRequest('Customer accounts are created through customer registration.');
  if (!STAFF_ROLES.includes(r.code as RoleCode)) throw badRequest('Choose one of the staff roles: Administrator, Sales Officer, Finance Officer or Storekeeper.');
  return r;
}

adminRouter.post('/users', requirePermission('users.manage'), async (req, res) => {
  const a = authOf(req);
  const input = parse(userSchema.extend({ password: z.string() }), req.body);
  if (!isStrongPassword(input.password)) throw badRequest(PASSWORD_RULES);
  const role = await assertAssignableRole(input.roleId);
  if (role.code === 'SUPER_ADMIN' && a.user.roleCode !== 'SUPER_ADMIN') throw forbidden('Only a Super Administrator can create another Super Administrator.');
  const hash = await hashPassword(input.password);
  const u = await withTx(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({ fullName: input.fullName, email: input.email, phone: input.phone ?? null, roleId: input.roleId, branchId: input.branchId ?? null, status: input.status, passwordHash: hash, mustChangePassword: true })
      .returning();
    await audit(tx, a, { action: 'user.create', entityType: 'user', entityId: u.id, summary: `Staff account created for ${u.fullName} (${role.name})` });
    return u;
  });
  res.status(201).json({ user: { id: u.id } });
});

adminRouter.put('/users/:id', requirePermission('users.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const input = parse(userSchema, req.body);
  const role = await assertAssignableRole(input.roleId);
  await withTx(async (tx) => {
    const [before] = await tx.select({ u: users, roleCode: roles.code }).from(users).innerJoin(roles, eq(roles.id, users.roleId)).where(eq(users.id, id));
    if (!before) throw notFound('User');
    if (before.roleCode === 'CUSTOMER') throw badRequest('Edit customers from the Customers screen.');
    if ((before.roleCode === 'SUPER_ADMIN' || role.code === 'SUPER_ADMIN') && a.user.roleCode !== 'SUPER_ADMIN') throw forbidden();
    if (id === a.user.id && (input.status !== 'ACTIVE' || role.id !== before.u.roleId)) throw badRequest('You cannot suspend yourself or change your own role.');
    // Never leave the platform without an active Super Administrator.
    if (before.roleCode === 'SUPER_ADMIN' && (role.code !== 'SUPER_ADMIN' || input.status !== 'ACTIVE')) {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(users)
        .innerJoin(roles, eq(roles.id, users.roleId))
        .where(and(eq(roles.code, 'SUPER_ADMIN'), eq(users.status, 'ACTIVE'), ne(users.id, id)));
      if (Number(n) === 0) throw conflict('At least one active Super Administrator is required.');
    }
    await tx.update(users).set({ fullName: input.fullName, email: input.email, phone: input.phone ?? null, roleId: input.roleId, branchId: input.branchId ?? null, status: input.status, updatedAt: new Date() }).where(eq(users.id, id));
    if (input.status === 'SUSPENDED') await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
    await audit(tx, a, {
      action: 'user.update',
      entityType: 'user',
      entityId: id,
      summary: `Staff account ${input.fullName} updated${before.u.roleId !== input.roleId ? ` — role changed to ${role.name}` : ''}${before.u.status !== input.status ? ` — ${input.status.toLowerCase()}` : ''}`,
    });
  });
  res.json({ ok: true });
});

adminRouter.post('/users/:id/reset-password', requirePermission('users.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const { password } = parse(z.object({ password: z.string() }), req.body);
  if (!isStrongPassword(password)) throw badRequest(PASSWORD_RULES);
  const hash = await hashPassword(password);
  await withTx(async (tx) => {
    const [u] = await tx.select({ u: users, roleCode: roles.code }).from(users).innerJoin(roles, eq(roles.id, users.roleId)).where(eq(users.id, id));
    if (!u) throw notFound('User');
    if (u.roleCode === 'SUPER_ADMIN' && a.user.roleCode !== 'SUPER_ADMIN') throw forbidden();
    await tx.update(users).set({ passwordHash: hash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null }).where(eq(users.id, id));
    await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
    await audit(tx, a, { action: 'user.reset_password', entityType: 'user', entityId: id, summary: `Temporary password set for ${u.u.fullName}` });
  });
  res.json({ ok: true });
});

/* ------------------------------------------------------ roles & permissions */

adminRouter.get('/roles', requirePermission('users.manage'), async (_req, res) => {
  const db = getDb();
  // Only the roles this company uses (the old dispatcher / driver roles are hidden).
  const r = (await db.select().from(roles).orderBy(asc(roles.id))).filter((x) => [...STAFF_ROLES, 'CUSTOMER'].includes(x.code as RoleCode));
  const rp = await db.select({ roleId: rolePermissions.roleId, code: permissions.code }).from(rolePermissions).innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId));
  const counts = await db.select({ roleId: users.roleId, n: sql<number>`count(*)::int` }).from(users).groupBy(users.roleId);
  res.json({
    roles: r.map((x) => ({ ...x, permissions: rp.filter((p) => p.roleId === x.id).map((p) => p.code), users: Number(counts.find((c) => c.roleId === x.id)?.n ?? 0) })),
    modules: PERMISSION_MODULES,
    permissions: await db.select().from(permissions).orderBy(asc(permissions.module), asc(permissions.code)),
  });
});

adminRouter.put('/roles/:id/permissions', requirePermission('roles.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const { permissions: codes } = parse(z.object({ permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])) }), req.body);
  await withTx(async (tx) => {
    const [role] = await tx.select().from(roles).where(eq(roles.id, id));
    if (!role) throw notFound('Role');
    if (role.code === 'SUPER_ADMIN') throw badRequest('Super Administrator permissions cannot be reduced.');
    if (role.code === 'CUSTOMER' && codes.length) throw badRequest('Customers cannot hold staff permissions.');
    if (role.code === 'DRIVER' && codes.some((c) => c !== 'deliveries.execute')) throw badRequest('Drivers can only hold the delivery execution permission.');
    const before = await tx.select({ code: permissions.code }).from(rolePermissions).innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId)).where(eq(rolePermissions.roleId, id));
    await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, id));
    if (codes.length) {
      const perms = await tx.select().from(permissions).where(inArray(permissions.code, codes));
      await tx.insert(rolePermissions).values(perms.map((p) => ({ roleId: id, permissionId: p.id })));
    }
    const b = new Set(before.map((x) => x.code));
    const added = codes.filter((c) => !b.has(c));
    const removed = [...b].filter((c) => !codes.includes(c));
    await audit(tx, a, { action: 'role.permissions', entityType: 'role', entityId: id, summary: `Permissions changed for ${role.name}: +${added.length} / −${removed.length}`, changes: { added, removed } });
  });
  invalidatePermissionCache();
  res.json({ ok: true });
});

/* --------------------------------------------------------------- settings */

adminRouter.get('/settings', requirePermission('settings.manage'), async (_req, res) => {
  res.json({ settings: await getSettings(), channels: { sms: config.SMS_PROVIDER, email: config.EMAIL_PROVIDER, whatsapp: config.WHATSAPP_PROVIDER } });
});

adminRouter.put('/settings/:key', requirePermission('settings.manage'), async (req, res) => {
  const a = authOf(req);
  const key = req.params.key as SettingsKey;
  if (!(key in SETTINGS_SCHEMAS)) throw notFound('Settings section');
  await withTx(async (tx) => {
    const { before, after } = await updateSetting(tx, key, req.body, a.user.id);
    await audit(tx, a, { action: 'settings.update', entityType: 'settings', entityId: key, summary: `Settings updated: ${key}`, changes: { before, after } as Record<string, unknown> });
  });
  res.json({ settings: await getSettings() });
});

adminRouter.post('/settings/branding/logo', requirePermission('settings.manage'), upload.single('logo'), async (req, res) => {
  const a = authOf(req);
  if (!req.file) throw badRequest('Choose an image to upload.');
  const path = await saveImage(req.file.buffer, 'branding');
  const s = await getSettings();
  await withTx(async (tx) => {
    await updateSetting(tx, 'branding', { ...s.branding, logoPath: path }, a.user.id);
    await audit(tx, a, { action: 'settings.logo', entityType: 'settings', entityId: 'branding', summary: 'Company logo uploaded' });
  });
  res.json({ logoPath: path });
});

/* --------------------------------------------------------------- branches */

const branchSchema = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().min(3).max(300),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  phone: optionalText(30),
  isDefault: z.boolean().default(false),
  active: z.boolean().default(true),
});

adminRouter.get('/branches', async (req, res) => {
  authOf(req);
  res.json({ branches: await getDb().select().from(branches).orderBy(desc(branches.isDefault), asc(branches.name)) });
});

async function saveBranch(input: z.infer<typeof branchSchema>, actor: ReturnType<typeof authOf>, id?: number) {
  return withTx(async (tx) => {
    if (input.isDefault) await tx.update(branches).set({ isDefault: false }).where(eq(branches.isDefault, true));
    const values = { ...input, latitude: input.latitude.toFixed(6), longitude: input.longitude.toFixed(6) };
    let row;
    if (id) {
      [row] = await tx.update(branches).set(values).where(eq(branches.id, id)).returning();
      if (!row) throw notFound('Branch');
    } else {
      [row] = await tx.insert(branches).values(values).returning();
    }
    const [def] = await tx.select({ id: branches.id }).from(branches).where(and(eq(branches.isDefault, true), eq(branches.active, true)));
    if (!def) throw badRequest('One active branch must be the default dispatch depot.');
    await audit(tx, actor, { action: id ? 'branch.update' : 'branch.create', entityType: 'branch', entityId: row.id, summary: `Branch ${row.name} ${id ? 'updated' : 'created'}` });
    return row;
  });
}

adminRouter.post('/branches', requirePermission('branches.manage'), async (req, res) => {
  res.status(201).json({ branch: await saveBranch(parse(branchSchema, req.body), authOf(req)) });
});
adminRouter.put('/branches/:id', requirePermission('branches.manage'), async (req, res) => {
  res.json({ branch: await saveBranch(parse(branchSchema, req.body), authOf(req), parse(idParam, req.params.id)) });
});

/* --------------------------------------------------------- payment methods */

const methodSchema = z.object({
  code: z.string().trim().min(2).max(40).toUpperCase(),
  name: z.string().trim().min(2).max(100),
  kind: z.enum(PAYMENT_METHOD_KINDS),
  instructions: optionalText(1000),
  payOnDelivery: z.boolean().default(false),
  requiresReference: z.boolean().default(true),
  active: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

adminRouter.post('/payment-methods', requirePermission('settings.manage'), async (req, res) => {
  const a = authOf(req);
  const input = parse(methodSchema, req.body);
  const m = await withTx(async (tx) => {
    const [m] = await tx.insert(paymentMethods).values(input).returning();
    await audit(tx, a, { action: 'payment_method.create', entityType: 'payment_method', entityId: m.id, summary: `Payment method ${m.name} added` });
    return m;
  });
  res.status(201).json({ method: m });
});

adminRouter.put('/payment-methods/:id', requirePermission('settings.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const input = parse(methodSchema, req.body);
  await withTx(async (tx) => {
    const [m] = await tx.update(paymentMethods).set(input).where(eq(paymentMethods.id, id)).returning();
    if (!m) throw notFound('Payment method');
    await audit(tx, a, { action: 'payment_method.update', entityType: 'payment_method', entityId: id, summary: `Payment method ${m.name} updated${input.active ? '' : ' (disabled)'}` });
  });
  res.json({ ok: true });
});

/* ------------------------------------------------- notification templates */

adminRouter.get('/notification-templates', requirePermission('settings.manage'), async (_req, res) => {
  const rows = await getDb().select().from(notificationTemplates).orderBy(asc(notificationTemplates.event), asc(notificationTemplates.channel));
  res.json({
    templates: rows,
    defaults: DEFAULT_TEMPLATES,
    events: NOTIFICATION_EVENTS,
    channels: NOTIFICATION_CHANNELS,
    providers: { SMS: config.SMS_PROVIDER, EMAIL: config.EMAIL_PROVIDER, WHATSAPP: config.WHATSAPP_PROVIDER },
  });
});

adminRouter.put('/notification-templates', requirePermission('settings.manage'), async (req, res) => {
  const a = authOf(req);
  const input = parse(
    z.object({ event: z.enum(NOTIFICATION_EVENTS), channel: z.enum(NOTIFICATION_CHANNELS), title: z.string().trim().min(2).max(200), body: z.string().trim().min(2).max(1000), active: z.boolean() }),
    req.body,
  );
  await withTx(async (tx) => {
    await tx
      .insert(notificationTemplates)
      .values({ ...input, updatedById: a.user.id })
      .onConflictDoUpdate({ target: [notificationTemplates.event, notificationTemplates.channel], set: { title: input.title, body: input.body, active: input.active, updatedById: a.user.id, updatedAt: new Date() } });
    await audit(tx, a, { action: 'template.update', entityType: 'notification_template', entityId: `${input.event}:${input.channel}`, summary: `Template ${input.event} (${input.channel}) updated` });
  });
  res.json({ ok: true });
});

adminRouter.get('/outbound-messages', requirePermission('settings.manage'), async (_req, res) => {
  res.json({ messages: await getDb().select().from(outboundMessages).orderBy(desc(outboundMessages.id)).limit(200), emailConfigured: emailConfigured() });
});

adminRouter.post('/outbound-messages/retry', requirePermission('settings.manage'), async (req, res) => {
  const a = authOf(req);
  const n = await retryFailed();
  await audit(getDb(), a, { action: 'messages.retry', entityType: 'settings', summary: `Re-queued ${n} failed message(s)` });
  res.json({ requeued: n });
});

/* -------------------------------------------------------------- audit log */

adminRouter.get('/audit-logs', requirePermission('audit.view'), async (req, res) => {
  const p = parse(paginationSchema, req.query);
  const conds = [];
  if (typeof req.query.entityType === 'string' && req.query.entityType) conds.push(eq(auditLogs.entityType, req.query.entityType));
  if (typeof req.query.entityId === 'string' && req.query.entityId) conds.push(eq(auditLogs.entityId, req.query.entityId));
  if (typeof req.query.actorId === 'string' && req.query.actorId) conds.push(eq(auditLogs.actorId, Number(req.query.actorId)));
  if (typeof req.query.q === 'string' && req.query.q.trim()) conds.push(or(ilike(auditLogs.summary, `%${req.query.q.trim()}%`), ilike(auditLogs.action, `%${req.query.q.trim()}%`)));
  const where = conds.length ? and(...conds) : undefined;
  const [{ n }] = await getDb().select({ n: sql<number>`count(*)::int` }).from(auditLogs).where(where);
  const rows = await getDb()
    .select({ a: auditLogs, actor: users.fullName })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorId))
    .where(where)
    .orderBy(desc(auditLogs.id))
    .limit(p.pageSize)
    .offset((p.page - 1) * p.pageSize);
  res.json({ total: Number(n), page: p.page, pageSize: p.pageSize, rows: rows.map((r) => ({ ...r.a, actor: r.actor })) });
});

/* ---------------------------------------------------------- task counts */

/** How many orders are waiting at each step — drives the badges and "Your tasks". */
adminRouter.get('/task-counts', async (_req, res) => {
  const r = ((await getDb().execute(sql`
    select
      count(*) filter (where status = 'NEW')::int as sales,
      count(*) filter (where status = 'AWAITING_PAYMENT')::int as finance,
      count(*) filter (where status in ('AWAITING_PAYMENT','READY_AT_STORE') and handover_id is null)::int as to_plan,
      (select count(*) from handovers h where h.status = 'PLANNED' and h.order_count > 0
        and not exists (select 1 from orders o where o.handover_id = h.id and not (o.status = 'READY_AT_STORE' and o.payment_status = 'PAID')))::int as store,
      (select count(*) from handovers h where h.status = 'PLANNED')::int as planned_trips,
      count(*) filter (where status = 'ON_THE_WAY')::int as on_the_way,
      count(*) filter (where status = 'PROBLEM_REPORTED')::int as problems,
      (select count(*) from payments where status = 'PENDING_VERIFICATION')::int as payments_to_check
    from orders`)) as unknown as { rows: Record<string, number>[] }).rows[0];
  res.json({
    sales: Number(r.sales),
    finance: Number(r.finance),
    toPlan: Number(r.to_plan),
    store: Number(r.store),
    plannedTrips: Number(r.planned_trips),
    onTheWay: Number(r.on_the_way),
    problems: Number(r.problems),
    paymentsToCheck: Number(r.payments_to_check),
  });
});

/* ------------------------------------------------------- go-live checklist */

/** What still has to be configured before the company can operate on the platform. */
adminRouter.get('/setup-status', requirePermission('settings.manage'), async (_req, res) => {
  const db = getDb();
  const s = await getSettings();
  const one = async (q: ReturnType<typeof sql>) => Number(((await db.execute(q)) as unknown as { rows: { n: number }[] }).rows[0].n);
  const roleCount = (code: string) => one(sql`select count(*)::int as n from users u join roles r on r.id = u.role_id where r.code = ${code} and u.status = 'ACTIVE'`);
  const [products, priced, stocked, sales, finance, store, methodsNoInfo, sample] = await Promise.all([
    one(sql`select count(*)::int as n from products where status = 'ACTIVE'`),
    one(sql`select count(*)::int as n from products where status = 'ACTIVE' and unit_price > 0`),
    one(sql`select count(*)::int as n from inventory i join products p on p.id = i.product_id where p.status = 'ACTIVE' and i.physical_qty > 0`),
    roleCount('ORDER_MANAGER'),
    roleCount('FINANCE_OFFICER'),
    roleCount('INVENTORY_MANAGER'),
    one(sql`select count(*)::int as n from payment_methods where active and not pay_on_delivery and coalesce(trim(instructions), '') = ''`),
    one(sql`select count(*)::int as n from products where description like 'DEV SAMPLE%' or sku like 'SMP-%'`),
  ]);
  const items = [
    { key: 'company', label: 'Company contact details', done: !!(s.company.phone && s.company.email), href: '/admin/settings', hint: 'Phone and e-mail shown to customers and on invoices.' },
    { key: 'branding', label: 'Logo and brand colours', done: !!s.branding.logoPath, href: '/admin/settings', hint: 'Upload the official logo.' },
    { key: 'products', label: 'Products with real prices and delivery weights', done: products > 0 && priced === products, href: '/admin/products', hint: 'Delivery weight decides which delivery way and how many trips.' },
    { key: 'stock', label: 'Opening stock recorded', done: stocked > 0, href: '/admin/inventory', hint: 'Customers can only order what is in stock.' },
    { key: 'payments', label: 'Payment instructions (merchant code / bank account)', done: methodsNoInfo === 0, href: '/admin/settings', hint: 'Settings → Payment methods.' },
    { key: 'sales', label: 'Sales Officer account', done: sales > 0, href: '/admin/users', hint: 'Receives new orders and chooses the delivery way.' },
    { key: 'finance', label: 'Finance Officer account', done: finance > 0, href: '/admin/users', hint: 'Confirms payments.' },
    { key: 'store', label: 'Storekeeper account', done: store > 0, href: '/admin/users', hint: 'Hands the trips Sales planned to the drivers.' },
    { key: 'phoneCodes', label: 'Phone codes for sign-up and password reset (WhatsApp or SMS)', done: codeChannels().length > 0, hint: 'Add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID (WhatsApp Business) or AT_API_KEY and AT_USERNAME (Africa\'s Talking SMS) to the hosting settings. Until then, customers sign up without a code.' },
    { key: 'email', label: 'E-mail sending (password resets, notifications)', done: emailConfigured(), hint: 'Set EMAIL_PROVIDER=smtp, SMTP_URL and EMAIL_FROM on the server.' },
  ];
  res.json({ items, ready: items.every((i) => i.done), sampleDataPresent: sample > 0, production: config.NODE_ENV === 'production' });
});
