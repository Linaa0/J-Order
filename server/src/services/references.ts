import { sql } from 'drizzle-orm';
import { formatReference, type ReferenceKind } from '@jgo/shared';
import type { Executor } from '../db/client';
import { kigaliYear } from '../lib/time';

/**
 * Allocates the next human-readable reference (e.g. JGO-2026-000001).
 *
 * The counter row is incremented with a single atomic
 * INSERT … ON CONFLICT DO UPDATE … RETURNING statement. Under concurrent
 * transactions PostgreSQL row-locks the counter, so two orders can never
 * receive the same number; the UNIQUE constraint on the reference column is a
 * second line of defence. Call this inside the transaction that creates the
 * record so a rollback does not leave the record without its number (a rolled
 * back increment simply leaves a gap, which is acceptable for references).
 */
export async function nextReference(tx: Executor, kind: ReferenceKind, now = new Date()): Promise<string> {
  const year = kigaliYear(now);
  const result = await tx.execute<{ value: number }>(sql`
    insert into counters (name, year, value) values (${kind}, ${year}, 1)
    on conflict (name, year) do update set value = counters.value + 1
    returning value
  `);
  const rows = (result as unknown as { rows: { value: number }[] }).rows;
  return formatReference(kind, year, Number(rows[0].value));
}
