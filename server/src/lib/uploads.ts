import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config';
import { eq } from 'drizzle-orm';
import { badRequest } from './errors';
import { getDb } from '../db/client';
import { storedFiles } from '../db/schema';

const SIGNATURES: { mime: string; ext: string; magic: number[] }[] = [
  { mime: 'image/png', ext: 'png', magic: [0x89, 0x50, 0x4e, 0x47] },
  { mime: 'image/jpeg', ext: 'jpg', magic: [0xff, 0xd8, 0xff] },
  { mime: 'image/webp', ext: 'webp', magic: [0x52, 0x49, 0x46, 0x46] },
];

/** Detects the real image type from its first bytes (never trust the declared MIME type). */
export function sniffImage(buf: Buffer) {
  const sig = SIGNATURES.find((s) => s.magic.every((b, i) => buf[i] === b));
  if (!sig) return null;
  if (sig.mime === 'image/webp' && buf.subarray(8, 12).toString('ascii') !== 'WEBP') return null;
  return sig;
}

/**
 * Stores an image with a random name and returns its public path
 * (/uploads/<subdir>/<name>). Kept on disk on a normal server, or in the
 * database on serverless hosting where the disk is temporary.
 */
export async function saveImage(buf: Buffer, subdir: 'products' | 'pod' | 'branding'): Promise<string> {
  const maxBytes = config.MAX_UPLOAD_MB * 1024 * 1024;
  if (buf.length > maxBytes) throw badRequest(`Image is larger than ${config.MAX_UPLOAD_MB} MB.`);
  const sig = sniffImage(buf);
  if (!sig) throw badRequest('Only PNG, JPEG or WebP images are accepted.');
  const name = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${sig.ext}`;
  const publicPath = `/uploads/${subdir}/${name}`;
  if (config.UPLOAD_STORAGE === 'database') {
    await getDb().insert(storedFiles).values({ path: publicPath, mimeType: sig.mime, sizeBytes: buf.length, data: buf });
    return publicPath;
  }
  const dir = path.join(config.UPLOAD_DIR, subdir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), buf);
  return publicPath;
}

export async function saveDataUrlImage(dataUrl: string, subdir: 'pod' | 'products' | 'branding'): Promise<string> {
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw badRequest('Invalid image data.');
  return saveImage(Buffer.from(m[2], 'base64'), subdir);
}

/** Reads an image kept in the database (UPLOAD_STORAGE=database). */
export async function readStoredFile(publicPath: string) {
  const [f] = await getDb().select().from(storedFiles).where(eq(storedFiles.path, publicPath));
  return f ?? null;
}
