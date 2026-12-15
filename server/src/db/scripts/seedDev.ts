import { config } from '../../config';
import { closeDb, getDb, initDb, runMigrations } from '../client';
import { ensureBootstrap } from '../bootstrap';
import { seedDevData } from '../devSeed';

if (config.NODE_ENV === 'production') {
  console.error('Refusing to load development sample data in production.');
  process.exit(1);
}
if (config.DATABASE_URL && process.env.ALLOW_DEV_SEED_ON_POSTGRES !== 'true') {
  console.error('DATABASE_URL is set. To load sample data into that PostgreSQL database, set ALLOW_DEV_SEED_ON_POSTGRES=true (development databases only).');
  process.exit(1);
}
await initDb();
await runMigrations();
await ensureBootstrap();
await seedDevData(getDb());
await closeDb();
