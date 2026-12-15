import fs from 'node:fs';
import { config } from '../../config';

if (config.NODE_ENV === 'production' || config.DATABASE_URL) {
  console.error('db:reset:dev only deletes the embedded development database. It refuses to run with DATABASE_URL or in production.');
  process.exit(1);
}
fs.rmSync(config.PGLITE_DIR, { recursive: true, force: true });
console.log(`Deleted development database at ${config.PGLITE_DIR}. Run "npm run db:seed:dev" to recreate it.`);
