import { DEFAULT_DELIVERY_WAYS, type DeliveryWay } from './delivery';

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
  /** WhatsApp number customers send orders to; empty means the phone number above. */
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
  maxQuantityPerLine: number;
}

export interface InventorySettings {
  defaultLowStockThreshold: number;
}

export interface AllSettings {
  company: CompanySettings;
  branding: BrandingSettings;
  deliveryWays: DeliveryWay[];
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
    // Public contact details from jibugasone.com/contact (editable in Settings → Company).
    phone: '+250 789 994 422',
    whatsapp: '',
    email: '',
    address: 'KG 684 St, No. 58, Kacyiru, Gasabo, Kigali',
    website: 'https://jibugasone.com',
    supportHours: '',
    currency: 'RWF',
    timezone: 'Africa/Kigali',
  },
  branding: {
    // Jibu Gas One brand: Jibu blue and the red "Gas One" mark.
    primaryColor: '#005499',
    accentColor: '#E2231A',
    logoPath: null,
  },
  // First Cycle (Kigali), First Truck and Second Truck (outside Kigali). Editable in Settings → Delivery ways.
  deliveryWays: DEFAULT_DELIVERY_WAYS,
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
    maxQuantityPerLine: 200,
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
