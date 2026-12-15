import { closeDb, dbKind, initDb, runMigrations } from '../client';

await initDb();
await runMigrations();
console.log(`Migrations applied (${dbKind()}).`);
await closeDb();
