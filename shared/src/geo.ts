export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371.0088;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance between two coordinates (haversine), in kilometres. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function centroid(points: LatLng[]): LatLng {
  if (!points.length) throw new Error('centroid of empty set');
  const lat = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const lng = points.reduce((s, p) => s + p.lng, 0) / points.length;
  return { lat, lng };
}

export function isValidCoordinate(p: Partial<LatLng> | null | undefined): p is LatLng {
  return (
    !!p &&
    typeof p.lat === 'number' &&
    typeof p.lng === 'number' &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180 &&
    !(p.lat === 0 && p.lng === 0)
  );
}

/** Rwanda's approximate bounding box — used to catch obviously wrong pins. */
export const RWANDA_BOUNDS = { minLat: -2.85, maxLat: -1.04, minLng: 28.85, maxLng: 30.9 };
export function isInRwanda(p: LatLng): boolean {
  return p.lat >= RWANDA_BOUNDS.minLat && p.lat <= RWANDA_BOUNDS.maxLat && p.lng >= RWANDA_BOUNDS.minLng && p.lng <= RWANDA_BOUNDS.maxLng;
}

/** Symmetric distance matrix (km). Index 0..n-1 follow the input order. */
export function distanceMatrix(points: LatLng[]): number[][] {
  const n = points.length;
  const m = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = haversineKm(points[i], points[j]);
      m[i][j] = d;
      m[j][i] = d;
    }
  }
  return m;
}
