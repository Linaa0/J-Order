import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  calculateOrderTotals,
  canTransition,
  evaluateTruck,
  formatReference,
  fromCents,
  haversineKm,
  multiplyMoney,
  optimizeRoute,
  recommendTruck,
  smallestCapacityClass,
  suggestAdditionsToGroups,
  suggestGroups,
  summarizePayments,
  sumMoney,
  sumWeightsKg,
  toCents,
  TransitionError,
  validateGroupComposition,
  assertNoOverpayment,
  DEFAULT_SETTINGS,
  type GroupingOptions,
  type GroupingOrder,
  type TruckCandidate,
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

describe('order status transitions', () => {
  const ctx = { paymentStatus: 'PAID' as const, payOnDelivery: false, requirePaymentBeforeDispatch: true };
  it('allows the normal lifecycle', () => {
    expect(canTransition('PENDING', 'APPROVED')).toBe(true);
    expect(canTransition('APPROVED', 'PROCESSING')).toBe(true);
    expect(canTransition('READY_FOR_DISPATCH', 'ASSIGNED')).toBe(true);
    expect(canTransition('OUT_FOR_DELIVERY', 'DELIVERED')).toBe(true);
  });
  it('never lets rejected / cancelled / delivered orders move on', () => {
    for (const from of ['REJECTED', 'CANCELLED', 'DELIVERED'] as const) {
      for (const to of ['APPROVED', 'ASSIGNED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'READY_FOR_DISPATCH'] as const) {
        expect(canTransition(from, to)).toBe(false);
      }
    }
    expect(() => assertTransition('REJECTED', 'APPROVED', ctx)).toThrow(TransitionError);
  });
  it('forbids skipping steps', () => {
    expect(canTransition('PENDING', 'OUT_FOR_DELIVERY')).toBe(false);
    expect(canTransition('APPROVED', 'ASSIGNED')).toBe(false);
    expect(canTransition('ASSIGNED', 'DELIVERED')).toBe(false);
  });
  it('requires a reason to reject or cancel', () => {
    expect(() => assertTransition('PENDING', 'REJECTED', ctx)).toThrow(/reason/);
    expect(() => assertTransition('PENDING', 'REJECTED', { ...ctx, reason: 'Duplicate order' })).not.toThrow();
  });
  it('blocks dispatch until paid unless paying on delivery', () => {
    expect(() => assertTransition('PROCESSING', 'READY_FOR_DISPATCH', { ...ctx, paymentStatus: 'PARTIALLY_PAID' })).toThrow(/paid/);
    expect(() => assertTransition('PROCESSING', 'READY_FOR_DISPATCH', { ...ctx, paymentStatus: 'UNPAID', payOnDelivery: true })).not.toThrow();
    expect(() => assertTransition('PROCESSING', 'READY_FOR_DISPATCH', { ...ctx, paymentStatus: 'UNPAID', requirePaymentBeforeDispatch: false })).not.toThrow();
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
    expect(formatReference('group', 2026, 12)).toBe('GROUP-2026-0012');
    expect(() => formatReference('order', 2026, 0)).toThrow();
  });
});

/* ------------------------------------------------------------ fleet logic */

const truck = (id: number, capacityKg: number, extra: Partial<TruckCandidate> = {}): TruckCandidate => ({
  id,
  code: `T${id}`,
  registrationNumber: `R${id}`,
  capacityKg,
  operationalStatus: 'ACTIVE',
  maintenanceStatus: 'OK',
  hasOpenDelivery: false,
  ...extra,
});

describe('truck capacity & allocation', () => {
  const fleet = [truck(3, 4500), truck(1, 2000), truck(2, 3500)];
  it('recommends the smallest available truck that fits (1,500 kg → 2 t)', () => {
    const load = sumWeightsKg(['300', '250', '400', '350', '200']);
    expect(recommendTruck(fleet, load, 100)!.truck.capacityKg).toBe(2000);
  });
  it('treats capacity as a hard upper limit', () => {
    expect(recommendTruck(fleet, '2000', 100)!.truck.capacityKg).toBe(2000);
    expect(recommendTruck(fleet, '2000.001', 100)!.truck.capacityKg).toBe(3500);
    expect(recommendTruck(fleet, '4500.5', 100)).toBeNull();
    expect(evaluateTruck(truck(1, 2000), '2100', 100)).toMatchObject({ fits: false });
  });
  it('applies the configured loading limit', () => {
    expect(recommendTruck(fleet, '1950', 95)!.truck.capacityKg).toBe(3500);
  });
  it('skips trucks that are booked, in maintenance or inactive', () => {
    const f2 = [truck(1, 2000, { hasOpenDelivery: true }), truck(4, 2000, { maintenanceStatus: 'IN_MAINTENANCE' }), truck(5, 2000, { operationalStatus: 'INACTIVE' }), truck(2, 3500)];
    const r = recommendTruck(f2, '1000', 100)!;
    expect(r.truck.id).toBe(2);
    expect(evaluateTruck(f2[0], '10', 100).reasons.join(' ')).toMatch(/already booked/);
  });
  it('maps loads to capacity classes', () => {
    expect(smallestCapacityClass(DEFAULT_SETTINGS.truckCapacities, '3600', 100)!.capacityKg).toBe(4500);
  });
});

/* -------------------------------------------------------- grouping engine */

const opts: GroupingOptions = { proximityKm: 3, maxStopsPerGroup: 8, requireSameDate: true, requireTimeWindowOverlap: true, maxLoadKg: 4500 };
const order = (id: number, lat: number, lng: number, extra: Partial<GroupingOrder> = {}): GroupingOrder => ({
  id,
  customerId: id,
  lat,
  lng,
  weightKg: '100',
  preferredDate: '2026-12-01',
  windowStart: '08:00',
  windowEnd: '12:00',
  ...extra,
});

describe('geographical grouping engine', () => {
  // Kimihurura cluster (~1 km apart) and a far-away Nyamirambo order (~6 km)
  const cluster = [order(1, -1.953, 30.093), order(2, -1.9445, 30.0905), order(3, -1.9565, 30.0985)];
  const far = order(4, -1.98, 30.044);

  it('computes haversine distance correctly', () => {
    // Kigali to Huye is roughly 82 km straight-line
    expect(haversineKm({ lat: -1.9441, lng: 30.0619 }, { lat: -2.5967, lng: 29.7394 })).toBeGreaterThan(75);
    expect(haversineKm({ lat: -1.9441, lng: 30.0619 }, { lat: -2.5967, lng: 29.7394 })).toBeLessThan(90);
  });
  it('groups nearby compatible orders and leaves distant ones single', () => {
    const r = suggestGroups([...cluster, far], opts);
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0].orderIds).toEqual([1, 2, 3]);
    expect(r.groups[0].totalWeightKg).toBe('300.000');
    expect(r.singles.map((s) => s.orderId)).toEqual([4]);
    expect(r.singles[0].reason).toBe('NO_NEARBY_ORDERS');
  });
  it('respects the configurable proximity threshold', () => {
    expect(suggestGroups(cluster, { ...opts, proximityKm: 0.5 }).groups).toHaveLength(0);
    expect(suggestGroups([...cluster, far], { ...opts, proximityKm: 10 }).groups[0].orderIds).toHaveLength(4);
  });
  it('does not group orders whose delivery dates conflict', () => {
    const r = suggestGroups([order(1, -1.953, 30.093), order(2, -1.9445, 30.0905, { preferredDate: '2026-12-02' })], opts);
    expect(r.groups).toHaveLength(0);
    expect(r.singles.every((s) => s.reason === 'SCHEDULE_CONFLICT')).toBe(true);
  });
  it('does not group orders whose time windows do not overlap', () => {
    const r = suggestGroups([order(1, -1.953, 30.093), order(2, -1.9445, 30.0905, { windowStart: '14:00', windowEnd: '17:00' })], opts);
    expect(r.groups).toHaveLength(0);
  });
  it('treats unspecified dates/windows as flexible', () => {
    const r = suggestGroups([order(1, -1.953, 30.093), order(2, -1.9445, 30.0905, { preferredDate: null, windowStart: null, windowEnd: null })], opts);
    expect(r.groups).toHaveLength(1);
  });
  it('never exceeds the largest truck capacity', () => {
    const heavy = [order(1, -1.953, 30.093, { weightKg: '1500' }), order(2, -1.9445, 30.0905, { weightKg: '1500' }), order(3, -1.9565, 30.0985, { weightKg: '1500' })];
    const r = suggestGroups(heavy, { ...opts, maxLoadKg: 3500 });
    for (const g of r.groups) expect(Number(g.totalWeightKg)).toBeLessThanOrEqual(3500);
    expect(r.groups[0].orderIds).toHaveLength(2);
  });
  it('flags orders heavier than any truck and orders without coordinates', () => {
    const r = suggestGroups([order(1, -1.953, 30.093, { weightKg: '5000' }), order(2, null as never, null as never)], opts);
    expect(r.singles.find((s) => s.orderId === 1)!.reason).toBe('EXCEEDS_TRUCK_CAPACITY');
    expect(r.singles.find((s) => s.orderId === 2)!.reason).toBe('NO_COORDINATES');
  });
  it('requires at least two different customers', () => {
    const r = suggestGroups([order(1, -1.953, 30.093, { customerId: 9 }), order(2, -1.9445, 30.0905, { customerId: 9 })], opts);
    expect(r.groups).toHaveLength(0);
  });
  it('respects the maximum number of stops', () => {
    const many = Array.from({ length: 6 }, (_, i) => order(i + 1, -1.953 + i * 0.001, 30.093));
    const r = suggestGroups(many, { ...opts, maxStopsPerGroup: 4 });
    expect(Math.max(...r.groups.map((g) => g.orderIds.length))).toBe(4);
  });
  it('never places an order in two suggestions', () => {
    const many = Array.from({ length: 12 }, (_, i) => order(i + 1, -1.95 + (i % 4) * 0.004, 30.09 + Math.floor(i / 4) * 0.004));
    const r = suggestGroups(many, { ...opts, maxStopsPerGroup: 3 });
    const ids = r.groups.flatMap((g) => g.orderIds);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('suggests adding a single to an existing group without applying it', () => {
    const existing = [{ id: 10, reference: 'GROUP-2026-0001', orders: cluster.slice(0, 2) }];
    const adds = suggestAdditionsToGroups([cluster[2], far], existing, opts);
    expect(adds).toEqual([expect.objectContaining({ orderId: 3, groupId: 10 })]);
    expect(existing[0].orders).toHaveLength(2); // untouched
  });
});

describe('group composition validation (split / merge / manual)', () => {
  it('requires at least two orders and blocks over-capacity groups', () => {
    expect(validateGroupComposition([order(1, -1.953, 30.093)], opts).errors.map((e) => e.code)).toContain('TOO_FEW_ORDERS');
    const heavy = [order(1, -1.953, 30.093, { weightKg: '3000' }), order(2, -1.9445, 30.0905, { weightKg: '2000' })];
    expect(validateGroupComposition(heavy, opts).errors.map((e) => e.code)).toContain('OVER_CAPACITY');
  });
  it('blocks conflicting dates when required, but only warns about spread', () => {
    const a = order(1, -1.953, 30.093);
    const b = order(2, -1.98, 30.044, { preferredDate: '2026-12-05' });
    const check = validateGroupComposition([a, b], opts);
    expect(check.errors.map((e) => e.code)).toContain('DATE_CONFLICT');
    const c = order(3, -1.98, 30.044);
    const check2 = validateGroupComposition([a, c], opts);
    expect(check2.errors).toHaveLength(0);
    expect(check2.warnings.map((w) => w.code)).toContain('SPREAD');
  });
  it('detects duplicate orders', () => {
    const a = order(1, -1.953, 30.093);
    expect(validateGroupComposition([a, a], opts).errors.map((e) => e.code)).toContain('DUPLICATE_ORDER');
  });
});

describe('route planning', () => {
  const depot = { lat: -1.9685, lng: 30.076 };
  it('visits stops in an efficient order from the depot', () => {
    // A is close to depot, C is far — B between them.
    const stops = [
      { id: 3, lat: -1.93, lng: 30.12 },
      { id: 1, lat: -1.965, lng: 30.08 },
      { id: 2, lat: -1.95, lng: 30.1 },
    ];
    const plan = optimizeRoute(depot, stops, { averageSpeedKmh: 30, serviceMinutesPerStop: 10, departureTime: '08:00' });
    expect(plan.stops.map((s) => s.id)).toEqual([1, 2, 3]);
    expect(plan.method).toBe('EXACT');
    expect(plan.stops[0].arrivalTime >= '08:00').toBe(true);
    expect(plan.totalDistanceKm).toBeGreaterThan(0);
  });
  it('prioritises customer time windows over raw distance', () => {
    const stops = [
      { id: 1, lat: -1.965, lng: 30.08, windowStart: '13:00', windowEnd: '15:00' },
      { id: 2, lat: -1.93, lng: 30.12, windowStart: '08:00', windowEnd: '09:00' },
    ];
    const plan = optimizeRoute(depot, stops, { averageSpeedKmh: 30, serviceMinutesPerStop: 10, departureTime: '08:00' });
    expect(plan.stops[0].id).toBe(2);
    expect(plan.windowViolations).toBe(0);
  });
  it('uses a heuristic for large trips and still returns every stop once', () => {
    const stops = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, lat: -1.95 + Math.sin(i) * 0.02, lng: 30.08 + Math.cos(i) * 0.02 }));
    const plan = optimizeRoute(depot, stops, { averageSpeedKmh: 30, serviceMinutesPerStop: 5, departureTime: '08:00' });
    expect(plan.method).toBe('HEURISTIC');
    expect(new Set(plan.stops.map((s) => s.id)).size).toBe(12);
  });
});
