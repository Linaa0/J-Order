/**
 * Delivery ways. The company has three, each limited to an area and a load
 * range. Defaults come from the company; administrators can adjust the
 * ranges in Settings → Delivery ways.
 */

export const DELIVERY_WAY_CODES = ['CYCLE', 'TRUCK_SMALL', 'TRUCK_LARGE'] as const;
export type DeliveryWayCode = (typeof DELIVERY_WAY_CODES)[number];

export const DELIVERY_AREAS = ['KIGALI', 'OUTSIDE'] as const;
export type DeliveryArea = (typeof DELIVERY_AREAS)[number];
export const DELIVERY_AREA_LABELS: Record<DeliveryArea, string> = { KIGALI: 'Kigali', OUTSIDE: 'Outside Kigali' };

export interface DeliveryWay {
  code: DeliveryWayCode;
  label: string;
  area: DeliveryArea;
  /** Below this the load normally waits for more orders (can still be sent as a special case). */
  minKg: number;
  /** One trip carries at most this much; more means extra trips. */
  maxKg: number;
  active: boolean;
}

export const DEFAULT_DELIVERY_WAYS: DeliveryWay[] = [
  { code: 'CYCLE', label: 'First Cycle', area: 'KIGALI', minKg: 100, maxKg: 500, active: true },
  { code: 'TRUCK_SMALL', label: 'First Truck', area: 'OUTSIDE', minKg: 2000, maxKg: 3500, active: true },
  { code: 'TRUCK_LARGE', label: 'Second Truck', area: 'OUTSIDE', minKg: 3500, maxKg: 7000, active: true },
];

export function findWay(ways: DeliveryWay[], code: string | null | undefined): DeliveryWay | null {
  return ways.find((w) => w.code === code) ?? null;
}

/** "100–500 kg" / "2–3.5 t" */
export function formatRange(w: Pick<DeliveryWay, 'minKg' | 'maxKg'>): string {
  const f = (kg: number) => (kg >= 1000 ? `${+(kg / 1000).toFixed(2)} t` : `${kg} kg`);
  if (w.minKg >= 1000 && w.maxKg >= 1000) return `${+(w.minKg / 1000).toFixed(2)}–${+(w.maxKg / 1000).toFixed(2)} t`;
  return `${f(w.minKg)}–${f(w.maxKg)}`;
}

/** Rwanda's 30 districts by province, used for the delivery address. */
export const RWANDA_DISTRICTS: { province: string; districts: string[] }[] = [
  { province: 'Kigali City', districts: ['Gasabo', 'Kicukiro', 'Nyarugenge'] },
  { province: 'Eastern Province', districts: ['Bugesera', 'Gatsibo', 'Kayonza', 'Kirehe', 'Ngoma', 'Nyagatare', 'Rwamagana'] },
  { province: 'Northern Province', districts: ['Burera', 'Gakenke', 'Gicumbi', 'Musanze', 'Rulindo'] },
  { province: 'Southern Province', districts: ['Gisagara', 'Huye', 'Kamonyi', 'Muhanga', 'Nyamagabe', 'Nyanza', 'Nyaruguru', 'Ruhango'] },
  { province: 'Western Province', districts: ['Karongi', 'Ngororero', 'Nyabihu', 'Nyamasheke', 'Rubavu', 'Rusizi', 'Rutsiro'] },
];
export const KIGALI_DISTRICTS = RWANDA_DISTRICTS[0].districts;

/** Rough box around Kigali City, used only when no district was given. */
const KIGALI_BOX = { minLat: -2.1, maxLat: -1.8, minLng: 29.95, maxLng: 30.33 };

/** Works out whether an address is in Kigali, from its district first and its map pin second. */
export function areaFor(district: string | null | undefined, lat?: number | null, lng?: number | null): DeliveryArea {
  const d = district?.trim().toLowerCase();
  if (d) {
    if (KIGALI_DISTRICTS.some((k) => d.includes(k.toLowerCase()))) return 'KIGALI';
    if (RWANDA_DISTRICTS.some((p) => p.districts.some((k) => d.includes(k.toLowerCase())))) return 'OUTSIDE';
  }
  if (lat != null && lng != null) {
    const inBox = lat >= KIGALI_BOX.minLat && lat <= KIGALI_BOX.maxLat && lng >= KIGALI_BOX.minLng && lng <= KIGALI_BOX.maxLng;
    return inBox ? 'KIGALI' : 'OUTSIDE';
  }
  return 'KIGALI';
}

/** Delivery ways allowed for an area. */
export function waysForArea(ways: DeliveryWay[], area: DeliveryArea): DeliveryWay[] {
  return ways.filter((w) => w.active && w.area === area);
}

/**
 * The delivery way the app proposes to Sales: in Kigali the cycle; outside
 * Kigali the smallest truck whose trip can carry the order.
 */
export function suggestDeliveryWay(ways: DeliveryWay[], area: DeliveryArea, weightKg: number): DeliveryWay | null {
  const options = waysForArea(ways, area).sort((a, b) => a.maxKg - b.maxKg);
  if (!options.length) return null;
  return options.find((w) => weightKg <= w.maxKg) ?? options[options.length - 1];
}

export type LoadState = 'EMPTY' | 'BELOW_MIN' | 'OK' | 'OVER_MAX';

export interface LoadCheck {
  state: LoadState;
  totalKg: number;
  /** Trips the vehicle needs (it comes back for the rest when over its maximum). */
  trips: number;
  /** Share of one trip's maximum, 0–1+, for meters. */
  fill: number;
  message: string;
}

/** Checks a set of orders against a delivery way's load range. */
export function checkLoad(way: Pick<DeliveryWay, 'label' | 'minKg' | 'maxKg'>, totalKg: number): LoadCheck {
  const kg = Math.round(totalKg * 100) / 100;
  const fill = way.maxKg > 0 ? kg / way.maxKg : 0;
  if (kg <= 0) return { state: 'EMPTY', totalKg: 0, trips: 0, fill: 0, message: 'Select orders to load.' };
  const trips = Math.max(1, Math.ceil(kg / way.maxKg));
  if (kg < way.minKg)
    return {
      state: 'BELOW_MIN',
      totalKg: kg,
      trips,
      fill,
      message: `${fmtKg(kg)} is below the ${fmtKg(way.minKg)} minimum. Normally this waits for more orders; send it only as a special case.`,
    };
  if (kg > way.maxKg)
    return {
      state: 'OVER_MAX',
      totalKg: kg,
      trips,
      fill,
      message: `${fmtKg(kg)} is more than one trip (${fmtKg(way.maxKg)}). The ${way.label.toLowerCase()} makes ${trips} trips and comes back for the rest.`,
    };
  return { state: 'OK', totalKg: kg, trips: 1, fill, message: `${fmtKg(kg)} fits in one trip.` };
}

function fmtKg(kg: number) {
  return kg >= 1000 ? `${(kg / 1000).toLocaleString('en-US', { maximumFractionDigits: 2 })} t` : `${kg.toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`;
}
