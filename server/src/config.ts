import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const here = path.dirname(fileURLToPath(import.meta.url));
/** Server package root (works from src/ under tsx and from dist/ after build). */
export const SERVER_ROOT = path.resolve(here, '..');

const bool = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  /** PostgreSQL connection string. When empty, an embedded PGlite database is used (development only). */
  DATABASE_URL: z.string().optional(),
  PGLITE_DIR: z.string().default(path.join(SERVER_ROOT, 'data', 'pglite')),
  APP_ORIGIN: z.string().default('http://localhost:5173'),
  SESSION_TTL_HOURS: z.coerce.number().default(12),
  COOKIE_SECURE: bool,
  TRUST_PROXY: bool,
  UPLOAD_DIR: z.string().default(path.join(SERVER_ROOT, 'uploads')),
  MAX_UPLOAD_MB: z.coerce.number().default(5),
  LOG_LEVEL: z.string().default('info'),
  /** Road routing provider: "none" (straight-line estimates) or "osrm". */
  ROUTING_PROVIDER: z.enum(['none', 'osrm']).default('none'),
  OSRM_URL: z.string().default('https://router.project-osrm.org'),
  /** Outbound messaging providers (not configured by default — messages are logged, never faked as sent). */
  SMS_PROVIDER: z.enum(['none']).default('none'),
  EMAIL_PROVIDER: z.enum(['none', 'smtp']).default('none'),
  /** e.g. smtps://user:password@smtp.example.com:465 */
  SMTP_URL: z.string().optional(),
  /** Sender shown on e-mails, e.g. "Jibu Gas One <orders@example.rw>" */
  EMAIL_FROM: z.string().optional(),
  WHATSAPP_PROVIDER: z.enum(['none']).default('none'),
  /** Development convenience: include verification/reset links in API responses. Never enable in production. */
  DEV_EXPOSE_TOKENS: bool,
  BOOTSTRAP_ADMIN_EMAIL: z.string().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().optional(),
  BOOTSTRAP_ADMIN_NAME: z.string().default('System Administrator'),
  /** Serve the built web client from this directory (production single-process deploy). */
  WEB_DIST_DIR: z.string().default(path.resolve(SERVER_ROOT, '..', 'web', 'dist')),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.issues);
  process.exit(1);
}

export const config = parsed.data;

if (config.NODE_ENV === 'production') {
  if (!config.DATABASE_URL) {
    console.error('DATABASE_URL is required in production. The embedded PGlite database is for development only.');
    process.exit(1);
  }
  if (config.DEV_EXPOSE_TOKENS) {
    console.error('DEV_EXPOSE_TOKENS must not be enabled in production.');
    process.exit(1);
  }
}

export const isDev = config.NODE_ENV === 'development';
export const isTest = config.NODE_ENV === 'test';
