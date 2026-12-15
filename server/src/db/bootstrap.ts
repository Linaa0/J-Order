import { eq, sql } from 'drizzle-orm';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSION_MODULES, PERMISSIONS, ROLE_CODES, ROLE_LABELS, STAFF_ROLES, type Permission } from '@jgo/shared';
import { config } from '../config';
import { hashPassword, isStrongPassword } from '../lib/crypto';
import { logger } from '../lib/logger';
import { getDb } from './client';
import { paymentMethods, permissions, rolePermissions, roles, users } from './schema';

const ROLE_DESCRIPTIONS: Record<string, string> = {
  SUPER_ADMIN: 'Full platform access, users, permissions and settings.',
  ORDER_MANAGER: 'Reviews and approves orders, verifies customers and payments, prepares orders for dispatch.',
  DISPATCHER: 'Groups orders, assigns trucks and drivers, plans and monitors deliveries.',
  DRIVER: 'Executes assigned delivery trips and records proof of delivery.',
  FINANCE_OFFICER: 'Verifies payments, manages balances and financial reports.',
  INVENTORY_MANAGER: 'Manages products, stock receipts, adjustments and low-stock alerts.',
  CUSTOMER: 'Places and tracks orders.',
};

/**
 * Idempotent production bootstrap: roles, permissions, default role grants,
 * generic payment-method types and (optionally) the first Super Administrator
 * from BOOTSTRAP_ADMIN_* environment variables. Never creates business data
 * such as products, prices, customers or trucks.
 */
export async function ensureBootstrap() {
  const db = getDb();
  await db.transaction(async (tx) => {
    // Permissions
    const moduleOf = (p: string) => PERMISSION_MODULES.find((m) => m.permissions.includes(p as Permission))?.module ?? 'Other';
    const known = new Set((await tx.select({ code: permissions.code }).from(permissions)).map((p) => p.code));
    const isUpgrade = known.size > 0;
    for (const [code, description] of Object.entries(PERMISSIONS)) {
      await tx.insert(permissions).values({ code, description, module: moduleOf(code) }).onConflictDoUpdate({ target: permissions.code, set: { description, module: moduleOf(code) } });
    }
    // Roles (default grants only applied when a role is first created — later edits by admins are preserved)
    const allPerms = await tx.select().from(permissions);
    // Upgrade: permissions introduced by a newer version are granted to the roles that have them by default.
    if (isUpgrade) {
      for (const perm of allPerms.filter((p) => !known.has(p.code))) {
        for (const code of ROLE_CODES) {
          if (!DEFAULT_ROLE_PERMISSIONS[code].includes(perm.code as Permission)) continue;
          const [role] = await tx.select().from(roles).where(eq(roles.code, code));
          if (role) await tx.insert(rolePermissions).values({ roleId: role.id, permissionId: perm.id }).onConflictDoNothing();
        }
      }
    }
    for (const code of ROLE_CODES) {
      const [existing] = await tx.select().from(roles).where(eq(roles.code, code));
      if (existing) {
        if (code === 'SUPER_ADMIN') {
          // Super admin always holds every staff permission (including newly added ones).
          for (const p of DEFAULT_ROLE_PERMISSIONS.SUPER_ADMIN) {
            const perm = allPerms.find((x) => x.code === p)!;
            await tx.insert(rolePermissions).values({ roleId: existing.id, permissionId: perm.id }).onConflictDoNothing();
          }
        }
        continue;
      }
      const [r] = await tx
        .insert(roles)
        .values({ code, name: ROLE_LABELS[code], description: ROLE_DESCRIPTIONS[code], isSystem: true, isStaff: STAFF_ROLES.includes(code) })
        .returning();
      const grants = DEFAULT_ROLE_PERMISSIONS[code];
      if (grants.length) {
        await tx.insert(rolePermissions).values(grants.map((p) => ({ roleId: r.id, permissionId: allPerms.find((x) => x.code === p)!.id })));
      }
    }
    // Generic payment method types (no provider integration is assumed; instructions are filled in by an admin)
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(paymentMethods);
    if (Number(n) === 0) {
      await tx.insert(paymentMethods).values([
        { code: 'MOBILE_MONEY', name: 'Mobile Money', kind: 'MOBILE_MONEY', requiresReference: true, payOnDelivery: false, sortOrder: 1, instructions: null },
        { code: 'BANK_TRANSFER', name: 'Bank Transfer', kind: 'BANK_TRANSFER', requiresReference: true, payOnDelivery: false, sortOrder: 2, instructions: null },
        { code: 'CASH_ON_DELIVERY', name: 'Cash on Delivery', kind: 'CASH', requiresReference: false, payOnDelivery: true, sortOrder: 3, instructions: 'Pay the driver in cash when your order is delivered.' },
      ]);
    }
  });

  if (config.BOOTSTRAP_ADMIN_EMAIL && config.BOOTSTRAP_ADMIN_PASSWORD) {
    const email = config.BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
    const [exists] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email}`);
    if (!exists) {
      if (!isStrongPassword(config.BOOTSTRAP_ADMIN_PASSWORD)) {
        logger.error('BOOTSTRAP_ADMIN_PASSWORD is too weak (min 10 chars incl. a letter and a number). Super admin not created.');
        return;
      }
      const [role] = await db.select().from(roles).where(eq(roles.code, 'SUPER_ADMIN'));
      await db.insert(users).values({
        email,
        fullName: config.BOOTSTRAP_ADMIN_NAME,
        passwordHash: await hashPassword(config.BOOTSTRAP_ADMIN_PASSWORD),
        roleId: role.id,
        mustChangePassword: true,
      });
      logger.info({ email }, 'Bootstrap Super Administrator created — change the password at first sign-in.');
    }
  }
}
