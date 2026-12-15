import { config } from './config';
import { closeDb, dbKind, initDb, runMigrations } from './db/client';
import { ensureBootstrap } from './db/bootstrap';
import { logger } from './lib/logger';
import { createApp } from './app';
import { startBackgroundJobs } from './services/messaging';

async function main() {
  await initDb();
  await runMigrations();
  await ensureBootstrap();
  const app = createApp();
  const stopJobs = startBackgroundJobs();
  const server = app.listen(config.PORT, () => {
    logger.info(
      { port: config.PORT, db: dbKind(), routing: config.ROUTING_PROVIDER, env: config.NODE_ENV },
      `Jibu Gas One API listening on http://localhost:${config.PORT}`,
    );
    if (dbKind() === 'pglite') logger.warn('Using the embedded PGlite development database. Set DATABASE_URL to use PostgreSQL.');
  });
  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    server.close();
    stopJobs();
    await closeDb();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start');
  process.exit(1);
});
