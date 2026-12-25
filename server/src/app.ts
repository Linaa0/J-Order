import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { sql } from 'drizzle-orm';
import { MulterError } from 'multer';
import { config, isTest } from './config';
import { getDb } from './db/client';
import { AppError, notFound, translateDbError, unauthorized } from './lib/errors';
import { logger } from './lib/logger';
import { authenticate, csrfGuard, requireStaff } from './http/auth';
import { authRouter } from './routes/auth';
import { publicRouter } from './routes/public';
import { customerRouter } from './routes/customer';
import { notificationsRouter } from './routes/notifications';
import { adminOrdersRouter } from './routes/admin/orders';
import { adminCustomersRouter } from './routes/admin/customers';
import { adminPaymentsRouter } from './routes/admin/payments';
import { adminStoreRouter } from './routes/admin/store';
import { adminInventoryRouter, adminProductsRouter } from './routes/admin/products';
import { adminReportsRouter } from './routes/admin/reports';
import { adminRouter } from './routes/admin/admin';
import { apiDocs } from './routes/docs';
import { readStoredFile } from './lib/uploads';
import { cleanup, processOutbound, retryFailed } from './services/messaging';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.TRUST_PROXY) app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          // Map tiles may come from any HTTPS tile provider configured at build time.
          'img-src': ["'self'", 'data:', 'blob:', 'https:'],
          'connect-src': ["'self'"],
          'style-src': ["'self'", "'unsafe-inline'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '200kb' }));

  if (!isTest) {
    app.use((req, res, next) => {
      const start = Date.now();
      res.on('finish', () => {
        if (req.path.startsWith('/api')) logger.info({ method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start, user: req.auth?.user.id }, 'request');
      });
      next();
    });
  }

  app.use(
    '/api',
    rateLimit({ windowMs: 60_000, limit: isTest ? 100_000 : process.env.NODE_ENV === 'production' ? 600 : 5000, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } } }),
  );
  app.use('/api', authenticate);
  app.use('/api', csrfGuard);

  app.get('/api/health', async (_req, res) => {
    await getDb().execute(sql`select 1`).catch(() => {
      throw new AppError(503, 'DB_DOWN', 'Database unavailable');
    });
    res.json({ ok: true, time: new Date().toISOString() });
  });
  // Daily housekeeping on serverless hosting (Vercel Cron calls this with the CRON_SECRET).
  app.get('/api/cron/daily', async (req, res) => {
    if (!config.CRON_SECRET || req.get('authorization') !== `Bearer ${config.CRON_SECRET}`) throw unauthorized();
    await cleanup();
    await retryFailed();
    await processOutbound(100);
    res.json({ ok: true });
  });
  app.get('/api/docs', apiDocs);
  app.use('/api/auth', authRouter);
  app.use('/api/public', publicRouter);
  app.use('/api/customer', customerRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/admin', requireStaff);
  app.use('/api/admin/orders', adminOrdersRouter);
  app.use('/api/admin/customers', adminCustomersRouter);
  app.use('/api/admin/payments', adminPaymentsRouter);
  app.use('/api/admin/store', adminStoreRouter);
  app.use('/api/admin/products', adminProductsRouter);
  app.use('/api/admin/inventory', adminInventoryRouter);
  app.use('/api/admin/reports', adminReportsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', (_req, _res, next) => next(notFound('Endpoint')));

  // Uploaded files: product images and branding are public.
  const uploadOpts = { fallthrough: false, dotfiles: 'deny' as const, index: false, setHeaders: (res: Response) => res.setHeader('X-Content-Type-Options', 'nosniff') };
  // On serverless hosting the images live in the database instead of on disk.
  const fromDatabase = (subdir: string) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw notFound('File');
      const file = await readStoredFile(`/uploads/${subdir}${req.path}`);
      if (!file) throw notFound('File');
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // Names are random and never reused, so the images can be cached for long.
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.end(file.data);
    } catch (e) {
      next(e);
    }
  };
  const serveUploads = (subdir: string) => {
    const db = fromDatabase(subdir);
    const disk = express.static(path.join(config.UPLOAD_DIR, subdir), uploadOpts);
    return (req: Request, res: Response, next: NextFunction) => (config.UPLOAD_STORAGE === 'database' ? db(req, res, next) : disk(req, res, next));
  };
  app.use('/uploads/products', serveUploads('products'));
  app.use('/uploads/branding', serveUploads('branding'));

  // Production: serve the built web client (single-page app).
  if (fs.existsSync(path.join(config.WEB_DIST_DIR, 'index.html'))) {
    app.use(
      express.static(config.WEB_DIST_DIR, {
        index: false,
        setHeaders: (res, file) => {
          // Hashed build assets never change; the shell, service worker and manifest must always revalidate.
          if (/[\\/]assets[\\/]/.test(file)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          else res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    app.get(/^\/(?!api|uploads).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(config.WEB_DIST_DIR, 'index.html'));
    });
  }

  // Centralised error handling
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    let e: AppError | null = err instanceof AppError ? err : translateDbError(err);
    if (!e && err instanceof MulterError) e = new AppError(400, 'UPLOAD', err.code === 'LIMIT_FILE_SIZE' ? `File is larger than ${config.MAX_UPLOAD_MB} MB.` : err.message);
    if (!e && (err as { type?: string })?.type === 'entity.parse.failed') e = new AppError(400, 'BAD_JSON', 'Malformed JSON body.');
    if (!e && (err as { type?: string })?.type === 'entity.too.large') e = new AppError(413, 'TOO_LARGE', 'Request is too large.');
    if (!e && (err as { status?: number })?.status === 404) e = notFound('File');
    if (!e) {
      logger.error({ err, path: req.path, method: req.method }, 'Unhandled error');
      e = new AppError(500, 'INTERNAL', 'Something went wrong on our side. The error has been logged.');
    }
    res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details } });
  });

  return app;
}
