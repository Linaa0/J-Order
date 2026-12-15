import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config';
import { badRequest } from './errors';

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

/** Stores an image buffer under UPLOAD_DIR/<subdir>/ with a random name; returns its public path. */
export function saveImage(buf: Buffer, subdir: 'products' | 'pod' | 'branding'): string {
  const maxBytes = config.MAX_UPLOAD_MB * 1024 * 1024;
  if (buf.length > maxBytes) throw badRequest(`Image is larger than ${config.MAX_UPLOAD_MB} MB.`);
  const sig = sniffImage(buf);
  if (!sig) throw badRequest('Only PNG, JPEG or WebP images are accepted.');
  const dir = path.join(config.UPLOAD_DIR, subdir);
  fs.mkdirSync(dir, { recursive: true });
  const name = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${sig.ext}`;
  fs.writeFileSync(path.join(dir, name), buf);
  return `/uploads/${subdir}/${name}`;
}

export function saveDataUrlImage(dataUrl: string, subdir: 'pod' | 'products' | 'branding'): string {
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw badRequest('Invalid image data.');
  return saveImage(Buffer.from(m[2], 'base64'), subdir);
}
