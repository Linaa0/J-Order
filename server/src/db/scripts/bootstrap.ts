import { closeDb, initDb, runMigrations } from '../client';
import { ensureBootstrap } from '../bootstrap';

await initDb();
await runMigrations();
await ensureBootstrap();
console.log('Bootstrap complete: roles, permissions and payment-method types are in place.');
await closeDb();
