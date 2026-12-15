import type { Executor } from '../db/client';
import { auditLogs } from '../db/schema';
import type { AuthContext } from '../http/auth';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | number | null;
  summary: string;
  changes?: Record<string, unknown> | null;
}

/** Writes an audit record in the same transaction as the change it describes. */
export async function audit(tx: Executor, actor: AuthContext | null, entry: AuditEntry, ip?: string | null) {
  await tx.insert(auditLogs).values({
    actorId: actor?.user.id ?? null,
    actorRole: actor?.user.roleCode ?? 'SYSTEM',
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId),
    summary: entry.summary,
    changes: entry.changes ?? null,
    ip: ip ?? actor?.ip ?? null,
  });
}
