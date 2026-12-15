import { centroid, haversineKm, isValidCoordinate, type LatLng } from './geo';
import { fromGrams, toGrams } from './money';
import { timeToMinutes } from './settings';

/**
 * Geographical order-grouping engine.
 *
 * Produces *suggestions* only. Nothing here mutates confirmed groups or
 * deliveries — a dispatcher must confirm a suggestion, and the server then
 * re-validates it inside a database transaction.
 */

export interface GroupingOrder {
  id: number;
  customerId: number;
  lat: number | null;
  lng: number | null;
  weightKg: string;
  preferredDate: string | null; // YYYY-MM-DD
  windowStart: string | null; // HH:MM
  windowEnd: string | null; // HH:MM
}

export interface GroupingOptions {
  proximityKm: number;
  maxStopsPerGroup: number;
  requireSameDate: boolean;
  requireTimeWindowOverlap: boolean;
  /** Largest usable load (kg) of a truck that could take the group. */
  maxLoadKg: number;
}

export interface SuggestedGroup {
  key: string; // deterministic key built from sorted order ids
  orderIds: number[];
  customerCount: number;
  totalWeightKg: string;
  centroid: LatLng;
  maxSpreadKm: number; // largest distance from the centroid
  maxPairDistanceKm: number;
  preferredDate: string | null;
  window: { start: string | null; end: string | null };
  score: number; // higher = better (used for ordering suggestions)
}

export type SingleReason =
  | 'NO_NEARBY_ORDERS'
  | 'NO_COORDINATES'
  | 'EXCEEDS_TRUCK_CAPACITY'
  | 'SCHEDULE_CONFLICT';

export interface SingleOrderResult {
  orderId: number;
  reason: SingleReason;
  nearestOrderId: number | null;
  nearestDistanceKm: number | null;
}

export interface GroupingResult {
  groups: SuggestedGroup[];
  singles: SingleOrderResult[];
}

interface Win {
  start: number | null;
  end: number | null;
}

const win = (o: GroupingOrder): Win => ({
  start: o.windowStart ? timeToMinutes(o.windowStart) : null,
  end: o.windowEnd ? timeToMinutes(o.windowEnd) : null,
});

function intersectWindows(a: Win, b: Win): Win | null {
  const start = a.start === null ? b.start : b.start === null ? a.start : Math.max(a.start, b.start);
  const end = a.end === null ? b.end : b.end === null ? a.end : Math.min(a.end, b.end);
  if (start !== null && end !== null && start >= end) return null;
  return { start, end };
}

function datesCompatible(a: string | null, b: string | null): boolean {
  return a === null || b === null || a === b;
}

const pt = (o: GroupingOrder): LatLng => ({ lat: o.lat as number, lng: o.lng as number });

export function ordersAreCompatible(a: GroupingOrder, b: GroupingOrder, opts: GroupingOptions): boolean {
  if (!isValidCoordinate({ lat: a.lat ?? NaN, lng: a.lng ?? NaN })) return false;
  if (!isValidCoordinate({ lat: b.lat ?? NaN, lng: b.lng ?? NaN })) return false;
  if (haversineKm(pt(a), pt(b)) > opts.proximityKm) return false;
  if (opts.requireSameDate && !datesCompatible(a.preferredDate, b.preferredDate)) return false;
  if (opts.requireTimeWindowOverlap && !intersectWindows(win(a), win(b))) return false;
  return true;
}

const fmt = (m: number | null) =>
  m === null ? null : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * Greedy density-seeded clustering:
 *  1. Exclude orders without coordinates or heavier than any truck can carry.
 *  2. Repeatedly seed a cluster with the order that has the most compatible
 *     unassigned neighbours.
 *  3. Grow the cluster with the candidate closest to its centroid, provided it is
 *     within the proximity threshold of both the centroid and its nearest member,
 *     its date and time window fit the cluster's, and the combined weight stays
 *     within the largest truck's usable capacity.
 *  4. Clusters with ≥ 2 orders from ≥ 2 customers become suggestions; all other
 *     orders remain single (with the reason).
 */
export function suggestGroups(orders: GroupingOrder[], opts: GroupingOptions): GroupingResult {
  const singles: SingleOrderResult[] = [];
  const maxLoadGrams = Math.max(0, opts.maxLoadKg) * 1000;
  const usable: GroupingOrder[] = [];

  for (const o of orders) {
    if (!isValidCoordinate({ lat: o.lat ?? NaN, lng: o.lng ?? NaN })) {
      singles.push({ orderId: o.id, reason: 'NO_COORDINATES', nearestOrderId: null, nearestDistanceKm: null });
    } else if (toGrams(o.weightKg) > maxLoadGrams) {
      singles.push({ orderId: o.id, reason: 'EXCEEDS_TRUCK_CAPACITY', nearestOrderId: null, nearestDistanceKm: null });
    } else {
      usable.push(o);
    }
  }

  // Deterministic processing order
  usable.sort((a, b) => a.id - b.id);
  const neighbours = new Map<number, Set<number>>();
  for (const o of usable) neighbours.set(o.id, new Set());
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      if (ordersAreCompatible(usable[i], usable[j], opts)) {
        neighbours.get(usable[i].id)!.add(usable[j].id);
        neighbours.get(usable[j].id)!.add(usable[i].id);
      }
    }
  }

  const byId = new Map(usable.map((o) => [o.id, o]));
  const unassigned = new Set(usable.map((o) => o.id));
  const groups: SuggestedGroup[] = [];
  const triedSeeds = new Set<number>();

  const liveNeighbourCount = (id: number) => [...neighbours.get(id)!].filter((n) => unassigned.has(n)).length;

  while (true) {
    let seed: GroupingOrder | null = null;
    let seedCount = 0;
    for (const id of unassigned) {
      if (triedSeeds.has(id)) continue;
      const c = liveNeighbourCount(id);
      if (c > seedCount || (c === seedCount && c > 0 && seed && id < seed.id)) {
        seed = byId.get(id)!;
        seedCount = c;
      }
    }
    if (!seed || seedCount === 0) break;
    triedSeeds.add(seed.id);

    const members: GroupingOrder[] = [seed];
    let w: Win = win(seed);
    let date = seed.preferredDate;
    let load = toGrams(seed.weightKg);

    while (members.length < opts.maxStopsPerGroup) {
      const c = centroid(members.map(pt));
      let best: GroupingOrder | null = null;
      let bestD = Infinity;
      let bestWin: Win | null = null;
      for (const id of unassigned) {
        if (members.some((m) => m.id === id)) continue;
        const cand = byId.get(id)!;
        // must be a direct neighbour of at least one member
        const nearestMember = Math.min(...members.map((m) => haversineKm(pt(m), pt(cand))));
        if (nearestMember > opts.proximityKm) continue;
        const dc = haversineKm(c, pt(cand));
        if (dc > opts.proximityKm) continue;
        if (opts.requireSameDate && !datesCompatible(date, cand.preferredDate)) continue;
        let nextWin: Win | null = w;
        if (opts.requireTimeWindowOverlap) {
          nextWin = intersectWindows(w, win(cand));
          if (!nextWin) continue;
        }
        if (load + toGrams(cand.weightKg) > maxLoadGrams) continue;
        if (dc < bestD || (dc === bestD && best && cand.id < best.id)) {
          best = cand;
          bestD = dc;
          bestWin = nextWin;
        }
      }
      if (!best) break;
      members.push(best);
      load += toGrams(best.weightKg);
      date = date ?? best.preferredDate;
      w = bestWin ?? w;
    }

    const customerCount = new Set(members.map((m) => m.customerId)).size;
    if (members.length >= 2 && customerCount >= 2) {
      for (const m of members) unassigned.delete(m.id);
      const pts = members.map(pt);
      const c = centroid(pts);
      const spread = Math.max(...pts.map((p) => haversineKm(c, p)));
      let maxPair = 0;
      for (let i = 0; i < pts.length; i++)
        for (let j = i + 1; j < pts.length; j++) maxPair = Math.max(maxPair, haversineKm(pts[i], pts[j]));
      const ids = members.map((m) => m.id).sort((a, b) => a - b);
      const fill = maxLoadGrams ? load / maxLoadGrams : 0;
      groups.push({
        key: ids.join('-'),
        orderIds: ids,
        customerCount,
        totalWeightKg: fromGrams(load),
        centroid: { lat: round6(c.lat), lng: round6(c.lng) },
        maxSpreadKm: round2(spread),
        maxPairDistanceKm: round2(maxPair),
        preferredDate: date,
        window: { start: fmt(w.start), end: fmt(w.end) },
        // Favour more stops, tighter clusters and better truck fill
        score: round2(members.length * 10 + fill * 20 - spread * 2),
      });
    }
  }

  // Remaining unassigned orders are singles; explain why.
  for (const id of unassigned) {
    const o = byId.get(id)!;
    let nearest: { id: number; d: number } | null = null;
    for (const other of usable) {
      if (other.id === id) continue;
      const d = haversineKm(pt(o), pt(other));
      if (!nearest || d < nearest.d) nearest = { id: other.id, d };
    }
    const hasCloseButIncompatible =
      nearest !== null && nearest.d <= opts.proximityKm && neighbours.get(id)!.size === 0;
    singles.push({
      orderId: id,
      reason: hasCloseButIncompatible ? 'SCHEDULE_CONFLICT' : 'NO_NEARBY_ORDERS',
      nearestOrderId: nearest?.id ?? null,
      nearestDistanceKm: nearest ? round2(nearest.d) : null,
    });
  }

  groups.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  singles.sort((a, b) => a.orderId - b.orderId);
  return { groups, singles };
}

export interface ExistingGroupForSuggestion {
  id: number;
  reference: string;
  orders: GroupingOrder[];
}

export interface AddToGroupSuggestion {
  orderId: number;
  groupId: number;
  groupReference: string;
  distanceToCentroidKm: number;
  newTotalWeightKg: string;
}

/**
 * Suggests adding single orders to existing, not-yet-dispatched groups.
 * Suggestions are never applied automatically.
 */
export function suggestAdditionsToGroups(
  singles: GroupingOrder[],
  groups: ExistingGroupForSuggestion[],
  opts: GroupingOptions,
): AddToGroupSuggestion[] {
  const out: AddToGroupSuggestion[] = [];
  for (const o of singles) {
    if (!isValidCoordinate({ lat: o.lat ?? NaN, lng: o.lng ?? NaN })) continue;
    let best: AddToGroupSuggestion | null = null;
    for (const g of groups) {
      if (g.orders.length >= opts.maxStopsPerGroup) continue;
      const check = validateGroupComposition([...g.orders, o], opts);
      if (check.errors.length || check.warnings.some((w) => w.code === 'SPREAD')) continue;
      const c = centroid(g.orders.filter((m) => m.lat !== null).map(pt));
      const d = haversineKm(c, pt(o));
      if (!best || d < best.distanceToCentroidKm) {
        best = {
          orderId: o.id,
          groupId: g.id,
          groupReference: g.reference,
          distanceToCentroidKm: round2(d),
          newTotalWeightKg: check.totalWeightKg,
        };
      }
    }
    if (best) out.push(best);
  }
  return out;
}

export interface CompositionIssue {
  code: 'TOO_FEW_ORDERS' | 'TOO_MANY_STOPS' | 'OVER_CAPACITY' | 'DATE_CONFLICT' | 'WINDOW_CONFLICT' | 'NO_COORDINATES' | 'SPREAD' | 'SINGLE_CUSTOMER' | 'DUPLICATE_ORDER';
  message: string;
}

export interface CompositionCheck {
  errors: CompositionIssue[];
  warnings: CompositionIssue[];
  totalWeightKg: string;
  maxSpreadKm: number;
  preferredDate: string | null;
}

/**
 * Validates a manual or edited group. Errors block the change on the server;
 * warnings are shown to the dispatcher, who may proceed deliberately.
 */
export function validateGroupComposition(orders: GroupingOrder[], opts: GroupingOptions): CompositionCheck {
  const errors: CompositionIssue[] = [];
  const warnings: CompositionIssue[] = [];
  const ids = new Set<number>();
  for (const o of orders) {
    if (ids.has(o.id)) errors.push({ code: 'DUPLICATE_ORDER', message: `Order ${o.id} appears more than once.` });
    ids.add(o.id);
  }
  if (orders.length < 2) errors.push({ code: 'TOO_FEW_ORDERS', message: 'A grouped delivery must contain at least two orders.' });
  if (orders.length > opts.maxStopsPerGroup)
    errors.push({ code: 'TOO_MANY_STOPS', message: `A group may contain at most ${opts.maxStopsPerGroup} stops.` });
  const grams = orders.reduce((s, o) => s + toGrams(o.weightKg), 0);
  if (grams > opts.maxLoadKg * 1000)
    errors.push({
      code: 'OVER_CAPACITY',
      message: `Combined weight ${(grams / 1000).toLocaleString('en-US')} kg exceeds the largest usable truck capacity (${opts.maxLoadKg.toLocaleString('en-US')} kg).`,
    });
  const located = orders.filter((o) => isValidCoordinate({ lat: o.lat ?? NaN, lng: o.lng ?? NaN }));
  if (located.length !== orders.length)
    errors.push({ code: 'NO_COORDINATES', message: 'Every order in a group needs a mapped delivery location.' });

  const dates = new Set(orders.map((o) => o.preferredDate).filter(Boolean));
  if (dates.size > 1) {
    const issue = { code: 'DATE_CONFLICT' as const, message: 'Orders have different preferred delivery dates.' };
    (opts.requireSameDate ? errors : warnings).push(issue);
  }
  let w: Win | null = { start: null, end: null };
  for (const o of orders) {
    w = w ? intersectWindows(w, win(o)) : null;
  }
  if (!w) {
    const issue = { code: 'WINDOW_CONFLICT' as const, message: 'Preferred delivery time windows do not overlap.' };
    (opts.requireTimeWindowOverlap ? errors : warnings).push(issue);
  }
  if (new Set(orders.map((o) => o.customerId)).size < 2 && orders.length >= 2)
    warnings.push({ code: 'SINGLE_CUSTOMER', message: 'All orders belong to the same customer.' });

  let spread = 0;
  if (located.length) {
    const c = centroid(located.map(pt));
    spread = Math.max(...located.map((o) => haversineKm(c, pt(o))));
    if (spread > opts.proximityKm)
      warnings.push({
        code: 'SPREAD',
        message: `Customers are spread up to ${spread.toFixed(1)} km from the group centre (threshold ${opts.proximityKm} km).`,
      });
  }
  return {
    errors,
    warnings,
    totalWeightKg: fromGrams(grams),
    maxSpreadKm: round2(spread),
    preferredDate: [...dates][0] ?? null,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
