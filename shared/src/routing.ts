import { distanceMatrix, type LatLng } from './geo';
import { minutesToTime, timeToMinutes } from './settings';

export interface RouteStopInput extends LatLng {
  id: number;
  windowStart?: string | null; // HH:MM
  windowEnd?: string | null; // HH:MM
}

export interface RouteOptions {
  averageSpeedKmh: number;
  serviceMinutesPerStop: number;
  departureTime: string; // HH:MM
  returnToDepot?: boolean;
  /**
   * Optional precomputed matrices (index 0 = depot, 1..n = stops in input order),
   * e.g. road distances from a routing provider. Haversine is used otherwise.
   */
  distanceKm?: number[][];
  durationMin?: number[][];
}

export interface PlannedStop {
  id: number;
  sequence: number; // 1-based
  legDistanceKm: number;
  arrivalMinutes: number; // minutes after midnight
  arrivalTime: string; // HH:MM
  departureMinutes: number;
  lateByMinutes: number;
}

export interface RoutePlan {
  stops: PlannedStop[];
  totalDistanceKm: number;
  totalDurationMinutes: number;
  returnLegKm: number;
  windowViolations: number;
  method: 'EXACT' | 'HEURISTIC';
}

const LATE_PENALTY_KM_PER_MIN = 0.5;
const EXACT_LIMIT = 8;

interface Ctx {
  dist: number[][];
  dur: number[][];
  stops: RouteStopInput[];
  opts: RouteOptions;
  start: number;
  windows: { start: number | null; end: number | null }[];
}

function simulate(order: number[], ctx: Ctx) {
  // order: stop indices 1..n (matrix indices)
  let t = ctx.start;
  let prev = 0;
  let km = 0;
  let late = 0;
  let violations = 0;
  const legs: { idx: number; leg: number; arrival: number; departure: number; late: number }[] = [];
  for (const idx of order) {
    const leg = ctx.dist[prev][idx];
    km += leg;
    t += ctx.dur[prev][idx];
    const w = ctx.windows[idx - 1];
    if (w.start !== null && t < w.start) t = w.start; // wait for window to open
    const arrival = t;
    const lateBy = w.end !== null && arrival > w.end ? arrival - w.end : 0;
    if (lateBy > 0) violations++;
    late += lateBy;
    t += ctx.opts.serviceMinutesPerStop;
    legs.push({ idx, leg, arrival, departure: t, late: lateBy });
    prev = idx;
  }
  let returnLeg = 0;
  if (ctx.opts.returnToDepot) {
    returnLeg = ctx.dist[prev][0];
    km += returnLeg;
    t += ctx.dur[prev][0];
  }
  return { km, late, violations, legs, end: t, returnLeg, cost: km + late * LATE_PENALTY_KM_PER_MIN };
}

function* permutations(arr: number[]): Generator<number[]> {
  if (arr.length <= 1) {
    yield arr.slice();
    return;
  }
  for (let i = 0; i < arr.length; i++) {
    const rest = arr.slice(0, i).concat(arr.slice(i + 1));
    for (const p of permutations(rest)) yield [arr[i], ...p];
  }
}

/**
 * Plans the visiting order of delivery stops starting from the depot.
 * Minimises distance plus a penalty for arriving after a customer's
 * preferred window. Up to 8 stops are solved exactly; larger trips use
 * nearest-neighbour construction refined with 2-opt.
 */
export function optimizeRoute(depot: LatLng, stops: RouteStopInput[], opts: RouteOptions): RoutePlan {
  if (!stops.length) {
    return { stops: [], totalDistanceKm: 0, totalDurationMinutes: 0, returnLegKm: 0, windowViolations: 0, method: 'EXACT' };
  }
  const points = [depot, ...stops];
  const dist = opts.distanceKm ?? distanceMatrix(points);
  const speed = Math.max(5, opts.averageSpeedKmh);
  const dur = opts.durationMin ?? dist.map((row) => row.map((km) => (km / speed) * 60));
  const ctx: Ctx = {
    dist,
    dur,
    stops,
    opts,
    start: timeToMinutes(opts.departureTime),
    windows: stops.map((s) => ({
      start: s.windowStart ? timeToMinutes(s.windowStart) : null,
      end: s.windowEnd ? timeToMinutes(s.windowEnd) : null,
    })),
  };
  const indices = stops.map((_, i) => i + 1);
  let best: number[];
  let method: RoutePlan['method'];

  if (indices.length <= EXACT_LIMIT) {
    method = 'EXACT';
    best = indices;
    let bestCost = simulate(best, ctx).cost;
    for (const p of permutations(indices)) {
      const c = simulate(p, ctx).cost;
      if (c < bestCost - 1e-9) {
        bestCost = c;
        best = p;
      }
    }
  } else {
    method = 'HEURISTIC';
    // Nearest neighbour, preferring earlier window ends on ties
    const remaining = new Set(indices);
    best = [];
    let cur = 0;
    while (remaining.size) {
      let pick = -1;
      let pickD = Infinity;
      for (const i of remaining) {
        const d = dist[cur][i];
        if (d < pickD) {
          pickD = d;
          pick = i;
        }
      }
      best.push(pick);
      remaining.delete(pick);
      cur = pick;
    }
    // 2-opt improvement on full cost (distance + lateness)
    let improved = true;
    let bestCost = simulate(best, ctx).cost;
    let guard = 0;
    while (improved && guard++ < 200) {
      improved = false;
      for (let i = 0; i < best.length - 1; i++) {
        for (let k = i + 1; k < best.length; k++) {
          const candidate = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
          const c = simulate(candidate, ctx).cost;
          if (c < bestCost - 1e-9) {
            best = candidate;
            bestCost = c;
            improved = true;
          }
        }
      }
    }
  }

  const sim = simulate(best, ctx);
  return {
    stops: sim.legs.map((l, i) => ({
      id: stops[l.idx - 1].id,
      sequence: i + 1,
      legDistanceKm: round2(l.leg),
      arrivalMinutes: Math.round(l.arrival),
      arrivalTime: minutesToTime(l.arrival),
      departureMinutes: Math.round(l.departure),
      lateByMinutes: Math.round(l.late),
    })),
    totalDistanceKm: round2(sim.km),
    totalDurationMinutes: Math.round(sim.end - ctx.start),
    returnLegKm: round2(sim.returnLeg),
    windowViolations: sim.violations,
    method,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
