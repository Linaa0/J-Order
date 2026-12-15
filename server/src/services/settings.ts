import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_SETTINGS, type AllSettings, type SettingsKey } from '@jgo/shared';
import { getDb, type Executor } from '../db/client';
import { companySettings } from '../db/schema';
import { badRequest } from '../lib/errors';
import { timeHHMM } from '../lib/validate';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour such as #0B3B5C');
const money = z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter an amount');
const day = z.object({ open: timeHHMM, close: timeHHMM, closed: z.boolean() });

export const SETTINGS_SCHEMAS: { [K in SettingsKey]: z.ZodType<AllSettings[K]> } = {
  company: z.object({
    name: z.string().trim().min(1).max(120),
    legalName: z.string().trim().max(200),
    tin: z.string().trim().max(20),
    phone: z.string().trim().max(40),
    whatsapp: z.string().trim().max(40).default(''),
    email: z.string().trim().max(160),
    address: z.string().trim().max(300),
    website: z.string().trim().max(200),
    supportHours: z.string().trim().max(200),
    currency: z.string().trim().length(3),
    timezone: z.string().trim().min(1),
  }),
  branding: z.object({ primaryColor: hex, accentColor: hex, logoPath: z.string().nullable() }),
  truckCapacities: z
    .array(z.object({ label: z.string().trim().min(1).max(40), capacityKg: z.number().int().min(100).max(60000) }))
    .min(1)
    .max(10)
    .refine((a) => new Set(a.map((c) => c.capacityKg)).size === a.length, 'Capacities must be unique'),
  dispatch: z.object({
    proximityKm: z.number().min(0.1).max(100),
    maxStopsPerGroup: z.number().int().min(2).max(40),
    requireSameDate: z.boolean(),
    requireTimeWindowOverlap: z.boolean(),
    loadingLimitPercent: z.number().min(50).max(100),
    averageSpeedKmh: z.number().min(5).max(120),
    serviceMinutesPerStop: z.number().min(0).max(240),
    defaultDepartureTime: timeHHMM,
    useRoadRouting: z.boolean(),
  }),
  deliveryFees: z.object({
    mode: z.enum(['NONE', 'FLAT', 'PER_KM']),
    flatFee: money,
    perKmFee: money,
    minimumFee: money,
    freeAboveAmount: money.nullable(),
  }),
  scheduling: z.object({
    businessHours: z.object({ mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day }),
    deliveryWindows: z
      .array(z.object({ start: timeHHMM, end: timeHHMM }).refine((w) => w.start < w.end, 'Window start must be before end'))
      .min(1)
      .max(12),
    minLeadTimeHours: z.number().min(0).max(168),
    maxDaysAhead: z.number().int().min(0).max(90),
  }),
  orders: z.object({
    requireVerifiedCustomer: z.boolean(),
    requirePaymentBeforeDispatch: z.boolean(),
    maxQuantityPerLine: z.number().int().min(1).max(100000),
    autoMoveToReview: z.boolean(),
  }),
  inventory: z.object({ defaultLowStockThreshold: z.number().int().min(0).max(100000) }),
};

let cache: { at: number; value: AllSettings } | null = null;
const TTL_MS = 10_000;

export function invalidateSettingsCache() {
  cache = null;
}

/** Loads all settings, merged over defaults (so new keys get sensible values). */
export async function getSettings(tx?: Executor): Promise<AllSettings> {
  if (!tx && cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const rows = await (tx ?? getDb()).select().from(companySettings);
  const value = structuredClone(DEFAULT_SETTINGS) as AllSettings;
  for (const row of rows) {
    const key = row.key as SettingsKey;
    if (!(key in value)) continue;
    const def = value[key];
    (value as unknown as Record<string, unknown>)[key] =
      Array.isArray(def) || Array.isArray(row.value) ? row.value : { ...(def as object), ...(row.value as object) };
  }
  if (!tx) cache = { at: Date.now(), value };
  return value;
}

export async function updateSetting<K extends SettingsKey>(tx: Executor, key: K, value: unknown, actorId: number) {
  const schema = SETTINGS_SCHEMAS[key];
  if (!schema) throw badRequest(`Unknown settings section "${key}"`);
  const r = schema.safeParse(value);
  if (!r.success) throw badRequest(r.error.issues[0]?.message ?? 'Invalid settings', { issues: r.error.issues }, 'VALIDATION');
  const existing = await tx.select().from(companySettings).where(eq(companySettings.key, key));
  if (existing.length) {
    await tx.update(companySettings).set({ value: r.data as object, updatedById: actorId, updatedAt: new Date() }).where(eq(companySettings.key, key));
  } else {
    await tx.insert(companySettings).values({ key, value: r.data as object, updatedById: actorId });
  }
  invalidateSettingsCache();
  return { before: existing[0]?.value ?? null, after: r.data };
}
