import type { NextFunction, Request, Response } from 'express';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Permission, RoleCode } from '@jgo/shared';
import { getDb } from '../db/client';
import { customers, drivers, permissions, rolePermissions, roles, sessions, users } from '../db/schema';
import { forbidden, unauthorized } from '../lib/errors';
import { sha256 } from '../lib/crypto';
import { config } from '../config';

export const SESSION_COOKIE = 'jgo_session';

export interface AuthContext {
  sessionId: string;
  user: {
    id: number;
    email: string;
    fullName: string;
    phone: string | null;
    roleId: number;
    roleCode: RoleCode;
    roleName: string;
    isStaff: boolean;
    mustChangePassword: boolean;
  };
  permissions: Set<Permission>;
  customerId: number | null;
  driverId: number | null;
  ip: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

const permCache = new Map<number, { at: number; perms: Set<Permission> }>();
const PERM_TTL = 30_000;

export function invalidatePermissionCache() {
  permCache.clear();
}

export async function loadRolePermissions(roleId: number): Promise<Set<Permission>> {
  const hit = permCache.get(roleId);
  if (hit && Date.now() - hit.at < PERM_TTL) return hit.perms;
  const rows = await getDb()
    .select({ code: permissions.code })
    .from(rolePermissions)
    .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(eq(rolePermissions.roleId, roleId));
  const perms = new Set(rows.map((r) => r.code as Permission));
  permCache.set(roleId, { at: Date.now(), perms });
  return perms;
}

/** Resolves the session cookie (if any) into req.auth. Never throws for anonymous requests. */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token || typeof token !== 'string' || token.length > 200) return next();
  const db = getDb();
  const sid = sha256(token);
  const now = new Date();
  const [row] = await db
    .select({
      session: sessions,
      user: users,
      role: roles,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(eq(sessions.id, sid), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)));
  if (!row || row.user.status !== 'ACTIVE') return next();

  // Sliding expiry, written at most every 5 minutes.
  if (now.getTime() - row.session.lastSeenAt.getTime() > 5 * 60_000) {
    await db
      .update(sessions)
      .set({ lastSeenAt: now, expiresAt: new Date(now.getTime() + config.SESSION_TTL_HOURS * 3600_000) })
      .where(eq(sessions.id, sid));
  }

  let customerId: number | null = null;
  let driverId: number | null = null;
  if (row.role.code === 'CUSTOMER') {
    const [c] = await db.select({ id: customers.id }).from(customers).where(eq(customers.userId, row.user.id));
    customerId = c?.id ?? null;
  } else if (row.role.code === 'DRIVER') {
    const [d] = await db.select({ id: drivers.id }).from(drivers).where(eq(drivers.userId, row.user.id));
    driverId = d?.id ?? null;
  }

  req.auth = {
    sessionId: sid,
    user: {
      id: row.user.id,
      email: row.user.email,
      fullName: row.user.fullName,
      phone: row.user.phone,
      roleId: row.role.id,
      roleCode: row.role.code as RoleCode,
      roleName: row.role.name,
      isStaff: row.role.isStaff,
      mustChangePassword: row.user.mustChangePassword,
    },
    permissions: await loadRolePermissions(row.role.id),
    customerId,
    driverId,
    ip: req.ip ?? null,
  };
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) throw unauthorized();
  next();
}

/** Requires ALL listed permissions. */
export function requirePermission(...perms: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) throw unauthorized();
    for (const p of perms) if (!req.auth.permissions.has(p)) throw forbidden();
    next();
  };
}

/** Requires ANY of the listed permissions. */
export function requireAnyPermission(...perms: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) throw unauthorized();
    if (!perms.some((p) => req.auth!.permissions.has(p))) throw forbidden();
    next();
  };
}

export function requireCustomer(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) throw unauthorized();
  if (req.auth.user.roleCode !== 'CUSTOMER' || !req.auth.customerId) throw forbidden('This area is for customer accounts.');
  next();
}

export function requireDriver(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) throw unauthorized();
  if (!req.auth.driverId || !req.auth.permissions.has('deliveries.execute')) throw forbidden('This area is for drivers.');
  next();
}

export function requireStaff(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) throw unauthorized();
  if (!req.auth.user.isStaff) throw forbidden();
  next();
}

export const can = (auth: AuthContext | undefined, p: Permission) => !!auth?.permissions.has(p);

/**
 * CSRF defence: state-changing requests must carry a custom header. Browsers
 * cannot add custom headers to cross-site requests without a CORS preflight,
 * which this API never grants.
 */
export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'jgo-web') throw forbidden('Missing request verification header.');
  next();
}
