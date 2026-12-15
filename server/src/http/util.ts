import type { Request } from 'express';
import { getDb, type Tx } from '../db/client';
import { AppError, translateDbError, unauthorized } from '../lib/errors';
import type { AuthContext } from './auth';

/** Runs fn in a database transaction; constraint violations become friendly business errors. */
export async function withTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await getDb().transaction(fn);
  } catch (e) {
    if (e instanceof AppError) throw e;
    const translated = translateDbError(e);
    if (translated) throw translated;
    throw e;
  }
}

export function authOf(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

export const qArray = (v: unknown): string[] | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const arr = Array.isArray(v) ? v : String(v).split(',');
  const out = arr.map((x) => String(x).trim()).filter(Boolean);
  return out.length ? out : undefined;
};
