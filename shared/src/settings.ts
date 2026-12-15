/**
 * Configurable business settings (stored as JSON in the company_settings table).
 * Defaults are deliberately neutral: no fees, prices or company facts are
 * invented. Administrators fill these in from Settings.
 */

export interface CompanySettings {
  name: string;
  legalName: string;
  tin: string;
  phone: string;
  /** WhatsApp number customers send their orders to (international format). */
  whatsapp: string;
  email: string;
  address: string;
  website: string;
  supportHours: string;
  currency: string;
  timezone: string;
}

export interface BrandingSettings {
  primaryColor: string; // hex
  accentColor: string; // hex
  logoPath: string | null; // uploaded file served from /uploads
}

export interface TruckCapacityClass {
  label: string;
  capacityKg: number;
}

export interface DispatchSettings {
  /** Max straight-line distance (km) between orders that may share a trip. */
  proximityKm: number;
  /** Max number of customer stops per grouped delivery. */
  maxStopsPerGroup: number;
  /** Orders must share the same preferred delivery date to be grouped. */
  requireSameDate: boolean;
  /** Preferred time windows must overlap to be grouped. */
  requireTimeWindowOverlap: boolean;
  /** Usable share of a truck's rated capacity (e.g. 95 = 5 % safety margin). Capacity is a hard limit. */
  loadingLimitPercent: number;
  /** Average road speed used for ETA estimates (km/h). */
  averageSpeedKmh: number;
  /** Time spent at each stop for unloading / exchange (minutes). */
  serviceMinutesPerStop: number;
  /** Planned departure time from the depot for scheduled trips (HH:MM). */
  defaultDepartureTime: string;
  /** Use the configured road-routing provider when available. */
  useRoadRouting: boolean;
}

export interface DeliveryFeeSettings {
  mode: 'NONE' | 'FLAT' | 'PER_KM';
  flatFee: string;
  perKmFee: string;
  minimumFee: string;
  /** Subtotal at or above which delivery is free (empty = never). */
  freeAboveAmount: string | null;
}

export interface TimeWindow {
  start: string; // HH:MM
  end: string; // HH:MM
}

export interface DaySchedule {
  open: string;
  close: string;
  closed: boolean;
}

export interface SchedulingSettings {
  businessHours: Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', DaySchedule>;
  deliveryWindows: TimeWindow[];
  minLeadTimeHours: number;
  maxDaysAhead: number;
}

export interface OrderSettings {
  /** Customers must verify their account before ordering. */
  requireVerifiedCustomer: boolean;
  /** Orders must be fully paid before release for dispatch (pay-on-delivery methods excepted). */
  requirePaymentBeforeDispatch: boolean;
  maxQuantityPerLine: number;
  /** Staff must manually approve orders (if false, orders still enter PENDING for review). */
  autoMoveToReview: boolean;
}

export interface InventorySettings {
  defaultLowStockThreshold: number;
}

export interface AllSettings {
  company: CompanySettings;
  branding: BrandingSettings;
  truckCapacities: TruckCapacityClass[];
  dispatch: DispatchSettings;
  deliveryFees: DeliveryFeeSettings;
  scheduling: SchedulingSettings;
  orders: OrderSettings;
  inventory: InventorySettings;
}

export type SettingsKey = keyof AllSettings;

const weekday: DaySchedule = { open: '08:00', close: '18:00', closed: false };

export const DEFAULT_SETTINGS: AllSettings = {
  company: {
    name: 'Jibu Gas One',
    legalName: '',
    tin: '',
    phone: '',
    whatsapp: '+250789994422',
    email: '',
    address: 'Kigali, Rwanda',
    website: '',
    supportHours: '',
    currency: 'RWF',
    timezone: 'Africa/Kigali',
  },
  branding: {
    primaryColor: '#0B3B5C',
    accentColor: '#E8591A',
    logoPath: null,
  },
  // The company's three truck categories. Editable in Settings → Fleet.
  truckCapacities: [
    { label: '2 tonnes', capacityKg: 2000 },
    { label: '3.5 tonnes', capacityKg: 3500 },
    { label: '4.5 tonnes', capacityKg: 4500 },
  ],
  dispatch: {
    proximityKm: 3,
    maxStopsPerGroup: 8,
    requireSameDate: true,
    requireTimeWindowOverlap: true,
    loadingLimitPercent: 100,
    averageSpeedKmh: 25,
    serviceMinutesPerStop: 10,
    defaultDepartureTime: '08:00',
    useRoadRouting: true,
  },
  deliveryFees: {
    mode: 'NONE',
    flatFee: '0',
    perKmFee: '0',
    minimumFee: '0',
    freeAboveAmount: null,
  },
  scheduling: {
    businessHours: {
      mon: weekday,
      tue: weekday,
      wed: weekday,
      thu: weekday,
      fri: weekday,
      sat: { open: '08:00', close: '14:00', closed: false },
      sun: { open: '08:00', close: '12:00', closed: true },
    },
    deliveryWindows: [
      { start: '08:00', end: '12:00' },
      { start: '12:00', end: '15:00' },
      { start: '15:00', end: '18:00' },
    ],
    minLeadTimeHours: 2,
    maxDaysAhead: 14,
  },
  orders: {
    requireVerifiedCustomer: false,
    requirePaymentBeforeDispatch: true,
    maxQuantityPerLine: 200,
    autoMoveToReview: false,
  },
  inventory: {
    defaultLowStockThreshold: 20,
  },
};

export function timeToMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new Error(`Invalid time "${hhmm}"`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function minutesToTime(min: number): string {
  const h = Math.floor(min / 60) % 24;
  const m = Math.round(min % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
