/**
 * Vercel serverless entry point. The same Express app as the single-server
 * build, without the long-running background timers: queued messages are sent
 * right after each request, and housekeeping runs from a daily Vercel Cron job.
 *
 * Database migrations and the roles/permissions bootstrap run during the
 * Vercel build (see scripts/vercel-build.mjs), not on each request.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { waitUntil } from '@vercel/functions';
import { initDb } from './db/client';
import { createApp } from './app';
import { processOutbound } from './services/messaging';
import { logger } from './lib/logger';

let appPromise: Promise<ReturnType<typeof createApp>> | null = null;

function getApp() {
  appPromise ??= initDb()
    .then(() => createApp())
    .catch((err) => {
      appPromise = null; // retry on the next request
      throw err;
    });
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  let app: ReturnType<typeof createApp>;
  try {
    app = await getApp();
  } catch (err) {
    logger.error({ err }, 'Failed to start the API');
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'DB_DOWN', message: 'The service is starting or the database is unavailable. Please try again.' } }));
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    // Send any e-mail/SMS this request queued, after the response has gone out.
    res.on('finish', () => waitUntil(processOutbound().catch((err) => logger.error({ err }, 'outbound worker'))));
  }
  app(req as never, res as never);
}
