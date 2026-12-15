// Vercel build: compile the web client and the API, then bring the database
// schema up to date (migrations + roles/permissions bootstrap). Migrations only
// add to the schema; they never delete business data.
import { execSync } from 'node:child_process';

const run = (cmd) => execSync(cmd, { stdio: 'inherit' });

run('npm run build');

const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (dbUrl) {
  run('node server/dist/db/scripts/bootstrap.js');
} else {
  console.warn('\n[vercel-build] No DATABASE_URL yet: skipped database migrations. Connect a database in Vercel → Storage, then redeploy.\n');
}
