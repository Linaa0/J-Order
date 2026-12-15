import { optimizeRoute, type LatLng, type RoutePlan, type RouteStopInput, type AllSettings } from '@jgo/shared';
import { config } from '../config';
import { logger } from '../lib/logger';

export interface RouteResult {
  plan: RoutePlan;
  source: 'ROAD' | 'STRAIGHT_LINE';
  geometry: [number, number][] | null; // [lat, lng] pairs for drawing
  note: string | null;
}

async function fetchJson(url: string, timeoutMs = 6000): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'jgo-dispatch/1.0' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

const coordStr = (pts: LatLng[]) => pts.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');

/**
 * Plans a delivery route from the depot through the stops.
 *
 * With ROUTING_PROVIDER=osrm (and road routing enabled in settings) the road
 * distance/duration matrix and the driving geometry come from OSRM. Otherwise —
 * or if the provider is unreachable — straight-line (haversine) distances and
 * the configured average speed are used, and the result is labelled
 * STRAIGHT_LINE so nobody mistakes it for a road distance.
 */
export async function planRoute(depot: LatLng, stops: RouteStopInput[], settings: AllSettings, departureTime?: string): Promise<RouteResult> {
  const opts = {
    averageSpeedKmh: settings.dispatch.averageSpeedKmh,
    serviceMinutesPerStop: settings.dispatch.serviceMinutesPerStop,
    departureTime: departureTime ?? settings.dispatch.defaultDepartureTime,
    returnToDepot: false,
  };
  if (settings.dispatch.useRoadRouting && config.ROUTING_PROVIDER === 'osrm' && stops.length) {
    try {
      const pts = [depot, ...stops];
      const table = await fetchJson(`${config.OSRM_URL}/table/v1/driving/${coordStr(pts)}?annotations=distance,duration`);
      if (table.code !== 'Ok') throw new Error(table.code);
      const distanceKm = (table.distances as number[][]).map((r) => r.map((m) => (m ?? 1e9) / 1000));
      const durationMin = (table.durations as number[][]).map((r) => r.map((s) => (s ?? 1e9) / 60));
      const plan = optimizeRoute(depot, stops, { ...opts, distanceKm, durationMin });
      let geometry: [number, number][] | null = null;
      try {
        const ordered = [depot, ...plan.stops.map((s) => stops.find((x) => x.id === s.id)!)];
        const route = await fetchJson(`${config.OSRM_URL}/route/v1/driving/${coordStr(ordered)}?overview=full&geometries=geojson`);
        if (route.code === 'Ok') {
          geometry = (route.routes[0].geometry.coordinates as [number, number][]).map(([lng, lat]) => [lat, lng]);
        }
      } catch (e) {
        logger.warn({ err: e }, 'OSRM geometry request failed');
      }
      return { plan, source: 'ROAD', geometry, note: null };
    } catch (e) {
      logger.warn({ err: e }, 'Road routing unavailable — falling back to straight-line estimates');
      const plan = optimizeRoute(depot, stops, opts);
      return { plan, source: 'STRAIGHT_LINE', geometry: null, note: 'Road routing provider unavailable; distances are straight-line estimates.' };
    }
  }
  const plan = optimizeRoute(depot, stops, opts);
  return {
    plan,
    source: 'STRAIGHT_LINE',
    geometry: null,
    note: config.ROUTING_PROVIDER === 'none' ? 'No road routing provider configured; distances are straight-line estimates.' : null,
  };
}
