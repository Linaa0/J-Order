import { fromCents, fromGrams, toCents, toGrams } from './money';
import type { DeliveryFeeSettings } from './settings';

export interface PricedLine {
  productId: number;
  quantity: number;
  unitPrice: string; // decimal string
  unitWeightKg: string; // decimal string — actual delivered weight per unit
}

export interface LineTotals {
  productId: number;
  quantity: number;
  lineTotal: string;
  lineWeightKg: string;
}

export interface OrderTotals {
  lines: LineTotals[];
  totalQuantity: number;
  totalWeightKg: string;
  subtotal: string;
  deliveryFee: string;
  total: string;
}

export class OrderValidationError extends Error {
  constructor(message: string) {
    super(message);
  }
}

/**
 * Computes all order figures from priced lines. Lines for the same product are
 * merged. Throws when the order is empty or a quantity is not a positive integer.
 */
export function calculateOrderTotals(
  lines: PricedLine[],
  feeSettings: DeliveryFeeSettings,
  distanceKm?: number | null,
): OrderTotals {
  if (!lines.length) throw new OrderValidationError('An order must contain at least one product.');
  const merged = new Map<number, PricedLine>();
  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new OrderValidationError('Each quantity must be a whole number greater than zero.');
    }
    const existing = merged.get(line.productId);
    if (existing) {
      if (existing.unitPrice !== line.unitPrice || existing.unitWeightKg !== line.unitWeightKg) {
        throw new OrderValidationError('Conflicting prices for the same product.');
      }
      existing.quantity += line.quantity;
    } else {
      merged.set(line.productId, { ...line });
    }
  }

  let subtotalCents = 0;
  let weightGrams = 0;
  let totalQuantity = 0;
  const out: LineTotals[] = [];
  for (const line of merged.values()) {
    const lineCents = toCents(line.unitPrice) * line.quantity;
    const lineGrams = toGrams(line.unitWeightKg) * line.quantity;
    subtotalCents += lineCents;
    weightGrams += lineGrams;
    totalQuantity += line.quantity;
    out.push({
      productId: line.productId,
      quantity: line.quantity,
      lineTotal: fromCents(lineCents),
      lineWeightKg: fromGrams(lineGrams),
    });
  }

  const feeCents = calculateDeliveryFeeCents(subtotalCents, feeSettings, distanceKm);
  return {
    lines: out,
    totalQuantity,
    totalWeightKg: fromGrams(weightGrams),
    subtotal: fromCents(subtotalCents),
    deliveryFee: fromCents(feeCents),
    total: fromCents(subtotalCents + feeCents),
  };
}

export function calculateDeliveryFeeCents(
  subtotalCents: number,
  s: DeliveryFeeSettings,
  distanceKm?: number | null,
): number {
  if (s.mode === 'NONE') return 0;
  if (s.freeAboveAmount && subtotalCents >= toCents(s.freeAboveAmount)) return 0;
  if (s.mode === 'FLAT') return toCents(s.flatFee || '0');
  if (s.mode === 'PER_KM') {
    const km = Math.max(0, distanceKm ?? 0);
    // Round per-km fee to whole cents
    const fee = Math.round(toCents(s.perKmFee || '0') * km);
    return Math.max(fee, toCents(s.minimumFee || '0'));
  }
  return 0;
}

/** Sum weights (kg decimal strings) exactly. */
export function sumWeightsKg(weights: (string | number)[]): string {
  return fromGrams(weights.reduce<number>((acc, w) => acc + toGrams(w), 0));
}
