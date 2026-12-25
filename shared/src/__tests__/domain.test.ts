import { describe, expect, it } from 'vitest';
import {
  areaFor,
  assertTransition,
  calculateOrderTotals,
  canTransition,
  checkLoad,
  DEFAULT_DELIVERY_WAYS,
  findWay,
  formatReference,
  fromCents,
  multiplyMoney,
  suggestDeliveryWay,
  summarizePayments,
  sumMoney,
  sumWeightsKg,
  toCents,
  TransitionError,
  assertNoOverpayment,
  DEFAULT_SETTINGS,
  waysForArea,
} from '../index';

const noFees = DEFAULT_SETTINGS.deliveryFees;

describe('money and weight arithmetic', () => {
  it('adds decimals exactly (no floating point drift)', () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(sumMoney(['0.10', '0.20'])).toBe('0.30');
    expect(multiplyMoney('19.99', 3)).toBe('59.97');
    expect(toCents('1234.5')).toBe(123450);
    expect(fromCents(-5)).toBe('-0.05');
  });
  it('rounds half-up beyond two decimals', () => {
    expect(toCents('1.005')).toBe(101);
    expect(toCents('1.004')).toBe(100);
  });
  it('rejects malformed values', () => {
    expect(() => toCents('12,50')).toThrow();
    expect(() => toCents('abc')).toThrow();
  });
  it('sums weights in grams', () => {
    expect(sumWeightsKg(['300', '250', '400', '350', '200'])).toBe('1500.000');
    expect(sumWeightsKg(['14.5', '27.333'])).toBe('41.833');
  });
});

describe('order totals', () => {
  const lines = [
    { productId: 1, quantity: 2, unitPrice: '9500', unitWeightKg: '14.5' },
    { productId: 2, quantity: 3, unitPrice: '18500.50', unitWeightKg: '27' },
  ];
  it('computes quantity, weight, subtotal and total', () => {
    const t = calculateOrderTotals(lines, noFees);
    expect(t.totalQuantity).toBe(5);
    expect(t.totalWeightKg).toBe('110.000');
    expect(t.subtotal).toBe('74501.50');
    expect(t.deliveryFee).toBe('0.00');
    expect(t.total).toBe('74501.50');
    expect(t.lines.find((l) => l.productId === 2)).toMatchObject({ quantity: 3, lineTotal: '55501.50', lineWeightKg: '81.000' });
  });
  it('merges duplicate product lines', () => {
    const t = calculateOrderTotals([...lines, { productId: 1, quantity: 1, unitPrice: '9500', unitWeightKg: '14.5' }], noFees);
    expect(t.lines).toHaveLength(2);
    expect(t.lines.find((l) => l.productId === 1)!.quantity).toBe(3);
  });
  it('rejects empty orders and non-positive / fractional quantities', () => {
    expect(() => calculateOrderTotals([], noFees)).toThrow(/at least one/);
    expect(() => calculateOrderTotals([{ ...lines[0], quantity: 0 }], noFees)).toThrow();
    expect(() => calculateOrderTotals([{ ...lines[0], quantity: -2 }], noFees)).toThrow();
    expect(() => calculateOrderTotals([{ ...lines[0], quantity: 1.5 }], noFees)).toThrow();
  });
  it('applies flat, per-km and free-above fees', () => {
    expect(calculateOrderTotals(lines, { ...noFees, mode: 'FLAT', flatFee: '1000' }).total).toBe('75501.50');
    expect(calculateOrderTotals(lines, { ...noFees, mode: 'FLAT', flatFee: '1000', freeAboveAmount: '50000' }).deliveryFee).toBe('0.00');
    expect(calculateOrderTotals(lines, { ...noFees, mode: 'PER_KM', perKmFee: '200', minimumFee: '500' }, 1.234).deliveryFee).toBe('500.00');
    expect(calculateOrderTotals(lines, { ...noFees, mode: 'PER_KM', perKmFee: '200', minimumFee: '500' }, 10).deliveryFee).toBe('2000.00');
  });
});

describe('order flow', () => {
  it('follows customer → sales → finance → store → customer', () => {
    expect(canTransition('NEW', 'AWAITING_PAYMENT')).toBe(true);
    expect(canTransition('AWAITING_PAYMENT', 'READY_AT_STORE')).toBe(true);
    expect(canTransition('READY_AT_STORE', 'ON_THE_WAY')).toBe(true);
    expect(canTransition('ON_THE_WAY', 'DELIVERED')).toBe(true);
    expect(canTransition('ON_THE_WAY', 'PROBLEM_REPORTED')).toBe(true);
    expect(canTransition('PROBLEM_REPORTED', 'RESOLVED')).toBe(true);
    expect(canTransition('PROBLEM_REPORTED', 'READY_AT_STORE')).toBe(true);
  });
  it('lets an order that was already paid skip the finance step', () => {
    expect(canTransition('NEW', 'READY_AT_STORE')).toBe(true);
  });
  it('never skips the store or moves closed orders', () => {
    expect(canTransition('AWAITING_PAYMENT', 'ON_THE_WAY')).toBe(false);
    expect(canTransition('NEW', 'DELIVERED')).toBe(false);
    for (const s of ['RESOLVED', 'CANCELLED'] as const) expect(canTransition(s, 'NEW')).toBe(false);
    expect(canTransition('ON_THE_WAY', 'CANCELLED')).toBe(false);
    expect(() => assertTransition('DELIVERED', 'DELIVERED')).toThrow(TransitionError);
  });
});

describe('delivery ways', () => {
  const ways = DEFAULT_DELIVERY_WAYS;
  const cycle = findWay(ways, 'CYCLE')!;
  it('knows Kigali from the district, then from the map pin', () => {
    expect(areaFor('Gasabo')).toBe('KIGALI');
    expect(areaFor('Kicukiro district')).toBe('KIGALI');
    expect(areaFor('Musanze')).toBe('OUTSIDE');
    expect(areaFor(null, -1.95, 30.06)).toBe('KIGALI');
    expect(areaFor(null, -1.5, 29.63)).toBe('OUTSIDE');
  });
  it('offers the cycle in Kigali and trucks outside', () => {
    expect(waysForArea(ways, 'KIGALI').map((w) => w.code)).toEqual(['CYCLE']);
    expect(waysForArea(ways, 'OUTSIDE').map((w) => w.code)).toEqual(['TRUCK_SMALL', 'TRUCK_LARGE']);
  });
  it('suggests the smallest truck whose trip carries the order', () => {
    expect(suggestDeliveryWay(ways, 'KIGALI', 700)!.code).toBe('CYCLE');
    expect(suggestDeliveryWay(ways, 'OUTSIDE', 800)!.code).toBe('TRUCK_SMALL');
    expect(suggestDeliveryWay(ways, 'OUTSIDE', 3500)!.code).toBe('TRUCK_SMALL');
    expect(suggestDeliveryWay(ways, 'OUTSIDE', 3600)!.code).toBe('TRUCK_LARGE');
  });
  it('checks a cycle load: under 100 kg waits, over 500 kg needs extra trips', () => {
    expect(checkLoad(cycle, 0).state).toBe('EMPTY');
    expect(checkLoad(cycle, 80).state).toBe('BELOW_MIN');
    expect(checkLoad(cycle, 100)).toMatchObject({ state: 'OK', trips: 1 });
    expect(checkLoad(cycle, 500)).toMatchObject({ state: 'OK', trips: 1 });
    expect(checkLoad(cycle, 501)).toMatchObject({ state: 'OVER_MAX', trips: 2 });
    expect(checkLoad(cycle, 1200)).toMatchObject({ state: 'OVER_MAX', trips: 3 });
  });
});

describe('payments', () => {
  it('derives payment status only from verified records', () => {
    expect(summarizePayments('1000.00', []).status).toBe('UNPAID');
    expect(summarizePayments('1000.00', [{ amount: '400', status: 'PENDING_VERIFICATION' }]).status).toBe('PENDING_VERIFICATION');
    const partial = summarizePayments('1000.00', [{ amount: '400', status: 'VERIFIED' }, { amount: '50', status: 'FAILED' }]);
    expect(partial).toMatchObject({ status: 'PARTIALLY_PAID', amountPaid: '400.00', outstanding: '600.00' });
    expect(summarizePayments('1000.00', [{ amount: '400', status: 'VERIFIED' }, { amount: '600', status: 'VERIFIED' }]).status).toBe('PAID');
    expect(summarizePayments('1000.00', [{ amount: '1000', status: 'REFUNDED' }]).status).toBe('REFUNDED');
  });
  it('prevents overpayment', () => {
    expect(() => assertNoOverpayment('1000.00', '600.00', '400.00')).not.toThrow();
    expect(() => assertNoOverpayment('1000.00', '600.00', '400.01')).toThrow(/exceed/);
    expect(() => assertNoOverpayment('1000.00', '0', '0')).toThrow();
  });
});

describe('order number format', () => {
  it('formats human-readable references', () => {
    expect(formatReference('order', 2026, 1)).toBe('JGO-2026-000001');
    expect(formatReference('handover', 2026, 12)).toBe('TRIP-2026-00012');
    expect(() => formatReference('order', 2026, 0)).toThrow();
  });
});
