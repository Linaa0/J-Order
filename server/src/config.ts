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
  /** Where uploaded images are kept: on disk (single server) or in the database (serverless). */
  UPLOAD_STORAGE: z.enum(['disk', 'database']).default('disk'),
  MAX_UPLOAD_MB: z.coerce.number().default(5),
  LOG_LEVEL: z.string().default('info'),
  /** Road routing provider: "none" (straight-line estimates) or "osrm". */
  ROUTING_PROVIDER: z.enum(['none', 'osrm']).default('none'),
  OSRM_URL: z.string().default('https://router.project-osrm.org'),
  /** Outbound messaging providers (not configured by default — messages are logged, never faked as sent). */
  SMS_PROVIDER: z.enum(['none', 'africastalking']).default('none'),
  /** Africa's Talking SMS (used for phone sign-up codes and password resets). */
  AT_API_KEY: z.string().optional(),
  AT_USERNAME: z.string().optional(),
  AT_SENDER_ID: z.string().optional(),
  /** Protects the scheduled-job endpoint (Vercel Cron sends it as a Bearer token). */
  CRON_SECRET: z.string().optional(),
  EMAIL_PROVIDER: z.enum(['none', 'smtp']).default('none'),
  /** e.g. smtps://user:password@smtp.example.com:465 */
  SMTP_URL: z.string().optional(),
  /** Sender shown on e-mails, e.g. "Jibu Gas One <orders@example.rw>" */
  EMAIL_FROM: z.string().optional(),
  /** "meta" = WhatsApp Business Platform (Cloud API), used for sign-up and reset codes. */
  WHATSAPP_PROVIDER: z.enum(['none', 'meta']).default('none'),
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  /** Name and language of the approved "Authentication" message template that carries the code. */
  WHATSAPP_OTP_TEMPLATE: z.string().default('verification_code'),
  WHATSAPP_OTP_TEMPLATE_LANG: z.string().default('en'),
  /** Authentication templates have a "copy code" button that also needs the code. */
  WHATSAPP_OTP_BUTTON: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  /** auto = require a phone code at sign-up whenever WhatsApp or SMS is set up; required; off. */
  PHONE_VERIFICATION: z.enum(['auto', 'required', 'off']).default('auto'),
  /** Development convenience: include verification/reset links in API responses. Never enable in production. */
  DEV_EXPOSE_TOKENS: bool,
  BOOTSTRAP_ADMIN_EMAIL: z.string().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().optional(),
  BOOTSTRAP_ADMIN_NAME: z.string().default('System Administrator'),
  /** Serve the built web client from this directory (production single-process deploy). */
  WEB_DIST_DIR: z.string().default(path.resolve(SERVER_ROOT, '..', 'web', 'dist')),
});

/**
 * On Vercel, fill in sensible production defaults from the platform's own
 * variables so the app works without extra configuration.
 */
export const isVercel = !!process.env.VERCEL;
const env: Record<string, string | undefined> = { ...process.env };
if (isVercel) {
  env.DATABASE_URL ||= process.env.POSTGRES_URL || process.env.DATABASE_URL_UNPOOLED;
  const prodHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const host = process.env.VERCEL_ENV === 'production' ? prodHost : process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL || prodHost;
  if (!env.APP_ORIGIN && host) env.APP_ORIGIN = `https://${host}`;
  env.COOKIE_SECURE ??= 'true';
  env.TRUST_PROXY ??= 'true';
  env.UPLOAD_STORAGE ??= 'database';
  env.MAX_UPLOAD_MB ??= '4';
  if (!env.EMAIL_PROVIDER && process.env.SMTP_URL) env.EMAIL_PROVIDER = 'smtp';
}
if (!env.SMS_PROVIDER && process.env.AT_API_KEY && process.env.AT_USERNAME) env.SMS_PROVIDER = 'africastalking';
if (!env.WHATSAPP_PROVIDER && process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) env.WHATSAPP_PROVIDER = 'meta';

const parsed = schema.safeParse(env);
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
