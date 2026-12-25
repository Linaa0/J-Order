import { z, type ZodType } from 'zod';
import { badRequest } from './errors';

/** Parses input with a Zod schema; throws a 400 with field-level messages. */
export function parse<T extends ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const fields: Record<string, string> = {};
    for (const issue of r.error.issues) {
      const key = issue.path.join('.') || '_';
      if (!fields[key]) fields[key] = issue.message;
    }
    const first = Object.entries(fields)[0];
    throw badRequest(first ? (first[0] === '_' ? first[1] : `${first[0]}: ${first[1]}`) : 'Invalid input', { fields }, 'VALIDATION');
  }
  return r.data;
}

export const idParam = z.coerce.number().int().positive();
export const decimalString = (opts: { min?: number; max?: number; scale?: number } = {}) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => new RegExp(`^\\d+(\\.\\d{1,${opts.scale ?? 2}})?$`).test(v), {
      message: `Must be a non-negative number with at most ${opts.scale ?? 2} decimals`,
    })
    .refine((v) => opts.min === undefined || Number(v) >= opts.min, { message: `Must be at least ${opts.min}` })
    .refine((v) => opts.max === undefined || Number(v) <= opts.max, { message: `Must be at most ${opts.max}` });

/**
 * Normalises Rwandan mobile numbers to +2507XXXXXXXX so "078…", "78…",
 * "250 78…" and "+250 78…" all identify the same customer. Other
 * international numbers are kept as typed (without spaces).
 */
export function normalizePhone(raw: string): string {
  const v = raw.trim().replace(/[\s\-().]/g, '');
  if (/^0[7]\d{8}$/.test(v)) return `+250${v.slice(1)}`;
  if (/^7\d{8}$/.test(v)) return `+250${v}`;
  if (/^250\d{9}$/.test(v)) return `+${v}`;
  if (/^00\d{9,15}$/.test(v)) return `+${v.slice(2)}`;
  return v;
}

export const phoneSchema = z
  .string()
  .trim()
  .transform(normalizePhone)
  .refine((v) => /^\+?\d{9,15}$/.test(v), { message: 'Enter a valid phone number, e.g. 078 XXX XXXX' });

export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const timeHHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
