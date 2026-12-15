/** Human-readable reference formats. Sequence values come from the database counter table. */
export const REFERENCE_FORMATS = {
  order: { prefix: 'JGO', pad: 6 },
  group: { prefix: 'GROUP', pad: 4 },
  delivery: { prefix: 'DLV', pad: 5 },
  payment: { prefix: 'PAY', pad: 6 },
} as const;

export type ReferenceKind = keyof typeof REFERENCE_FORMATS;

export function formatReference(kind: ReferenceKind, year: number, seq: number): string {
  if (!Number.isInteger(seq) || seq <= 0) throw new Error('Sequence must be a positive integer');
  const f = REFERENCE_FORMATS[kind];
  return `${f.prefix}-${year}-${String(seq).padStart(f.pad, '0')}`;
}

export function parseReference(ref: string): { prefix: string; year: number; seq: number } | null {
  const m = /^([A-Z]+)-(\d{4})-(\d+)$/.exec(ref);
  if (!m) return null;
  return { prefix: m[1], year: Number(m[2]), seq: Number(m[3]) };
}
