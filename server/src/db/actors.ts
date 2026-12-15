import { eq } from 'drizzle-orm';
import type { Permission, RoleCode } from '@jgo/shared';
import type { Executor } from './client';
import { customers, drivers, permissions, rolePermissions, roles, users } from './schema';
import type { AuthContext } from '../http/auth';

/** Builds an AuthContext for a user id (used by seed scripts and tests to call services directly). */
export async function actorFor(tx: Executor, userId: number): Promise<AuthContext> {
  const [row] = await tx.select({ u: users, r: roles }).from(users).innerJoin(roles, eq(roles.id, users.roleId)).where(eq(users.id, userId));
  const perms = await tx
    .select({ code: permissions.code })
    .from(rolePermissions)
    .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(eq(rolePermissions.roleId, row.r.id));
  const [c] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.userId, userId));
  const [d] = await tx.select({ id: drivers.id }).from(drivers).where(eq(drivers.userId, userId));
  return {
    sessionId: 'internal',
    user: {
      id: row.u.id,
      email: row.u.email,
      fullName: row.u.fullName,
      phone: row.u.phone,
      roleId: row.r.id,
      roleCode: row.r.code as RoleCode,
      roleName: row.r.name,
      isStaff: row.r.isStaff,
      mustChangePassword: false,
    },
    permissions: new Set(perms.map((p) => p.code as Permission)),
    customerId: c?.id ?? null,
    driverId: d?.id ?? null,
    ip: null,
  };
}
