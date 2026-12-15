import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { config, SERVER_ROOT } from '../config';
import * as schema from './schema';

export type DB = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
/** Anything that can run queries: the root db or an open transaction. */
export type Executor = DB | Tx;

interface DbHandle {
  db: DB;
  kind: 'postgres' | 'pglite';
  close: () => Promise<void>;
}

let handle: DbHandle | null = null;

export function migrationsFolder(): string {
  const candidates = [path.join(SERVER_ROOT, 'drizzle'), path.resolve(process.cwd(), 'drizzle')];
  const found = candidates.find((c) => fs.existsSync(path.join(c, 'meta', '_journal.json')));
  if (!found) throw new Error(`Migrations folder not found (looked in ${candidates.join(', ')})`);
  return found;
}

/**
 * Opens the database. Uses PostgreSQL when DATABASE_URL is set; otherwise an
 * embedded PGlite (real PostgreSQL compiled to WASM) stored on disk, or in
 * memory when `memory` is true (tests).
 */
export async function initDb(opts: { memory?: boolean; url?: string } = {}): Promise<DbHandle> {
  if (handle) return handle;
  const url = opts.url ?? (opts.memory ? undefined : config.DATABASE_URL);
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    // Store and compare timestamps in UTC; the UI renders them in Africa/Kigali.
    pool.on('connect', (c) => c.query(`SET TIME ZONE 'UTC'`).catch(() => undefined));
    handle = { db: drizzlePg(pool, { schema }), kind: 'postgres', close: () => pool.end() };
  } else {
    const dataDir = opts.memory ? undefined : config.PGLITE_DIR;
    if (dataDir) fs.mkdirSync(dataDir, { recursive: true });
    const client = new PGlite(dataDir);
    await client.waitReady;
    const db = drizzlePglite(client, { schema }) as unknown as DB;
    handle = { db, kind: 'pglite', close: () => client.close() };
  }
  return handle;
}

export async function runMigrations(): Promise<void> {
  if (!handle) throw new Error('Database not initialised');
  const folder = migrationsFolder();
  if (handle.kind === 'postgres') await migratePg(handle.db, { migrationsFolder: folder });
  else await migratePglite(handle.db as never, { migrationsFolder: folder });
}

export function getDb(): DB {
  if (!handle) throw new Error('Database not initialised — call initDb() first');
  return handle.db;
}

export function dbKind(): 'postgres' | 'pglite' | null {
  return handle?.kind ?? null;
}

export async function closeDb(): Promise<void> {
  if (handle) {
    await handle.close();
    handle = null;
  }
}
