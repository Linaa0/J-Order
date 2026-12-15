import { toGrams } from './money';
import type { TruckCapacityClass } from './settings';

export interface TruckCandidate {
  id: number;
  code: string;
  registrationNumber: string;
  capacityKg: number;
  operationalStatus: string; // ACTIVE | INACTIVE | RETIRED
  maintenanceStatus: string; // OK | DUE | IN_MAINTENANCE
  hasOpenDelivery: boolean;
}

export interface TruckEvaluation {
  truck: TruckCandidate;
  available: boolean;
  fits: boolean;
  usableCapacityKg: number;
  remainingKg: number;
  utilizationPercent: number;
  reasons: string[];
  warnings: string[];
}

/** Usable capacity after applying the loading-limit percentage (capacity is a hard upper limit). */
export function usableCapacityKg(capacityKg: number, loadingLimitPercent: number): number {
  const pct = Math.min(100, Math.max(1, loadingLimitPercent));
  return Math.floor((capacityKg * pct) / 100);
}

export function truckAvailabilityReasons(t: TruckCandidate): string[] {
  const reasons: string[] = [];
  if (t.operationalStatus !== 'ACTIVE') reasons.push(`Truck is ${t.operationalStatus.toLowerCase()}.`);
  if (t.maintenanceStatus === 'IN_MAINTENANCE') reasons.push('Truck is in maintenance.');
  if (t.hasOpenDelivery) reasons.push('Truck is already booked on an open delivery.');
  return reasons;
}

export function evaluateTruck(t: TruckCandidate, loadKg: string | number, loadingLimitPercent: number): TruckEvaluation {
  const loadGrams = toGrams(loadKg);
  const usable = usableCapacityKg(t.capacityKg, loadingLimitPercent);
  const reasons = truckAvailabilityReasons(t);
  const warnings: string[] = [];
  const fits = loadGrams <= usable * 1000;
  if (!fits) {
    reasons.push(`Load of ${(loadGrams / 1000).toFixed(1)} kg exceeds usable capacity of ${usable} kg.`);
  }
  if (t.maintenanceStatus === 'DUE') warnings.push('Maintenance is due on this truck.');
  const utilization = usable > 0 ? (loadGrams / 1000 / usable) * 100 : 0;
  if (fits && utilization < 25) warnings.push('Truck would be less than 25 % loaded — a smaller truck may be more economical.');
  return {
    truck: t,
    available: truckAvailabilityReasons(t).length === 0,
    fits,
    usableCapacityKg: usable,
    remainingKg: Math.round((usable * 1000 - loadGrams) / 1000),
    utilizationPercent: Math.round(utilization * 10) / 10,
    reasons,
    warnings,
  };
}

/**
 * Recommends the smallest available truck whose usable capacity can carry the
 * load. Ties on capacity are broken by truck code for determinism. Returns
 * null when no available truck fits.
 */
export function recommendTruck(
  trucks: TruckCandidate[],
  loadKg: string | number,
  loadingLimitPercent: number,
): TruckEvaluation | null {
  const evaluations = trucks
    .map((t) => evaluateTruck(t, loadKg, loadingLimitPercent))
    .filter((e) => e.available && e.fits)
    .sort((a, b) => a.truck.capacityKg - b.truck.capacityKg || a.truck.code.localeCompare(b.truck.code));
  return evaluations[0] ?? null;
}

/** Validates a hard assignment: throws with a clear reason when the truck can't take the load. */
export function assertTruckCanCarry(t: TruckCandidate, loadKg: string | number, loadingLimitPercent: number): TruckEvaluation {
  const e = evaluateTruck(t, loadKg, loadingLimitPercent);
  if (!e.available || !e.fits) {
    throw new Error(e.reasons.join(' '));
  }
  return e;
}

/** Smallest configured capacity class that can carry a load (used for planning before trucks are chosen). */
export function smallestCapacityClass(
  classes: TruckCapacityClass[],
  loadKg: string | number,
  loadingLimitPercent: number,
): TruckCapacityClass | null {
  const grams = toGrams(loadKg);
  return (
    [...classes]
      .sort((a, b) => a.capacityKg - b.capacityKg)
      .find((c) => usableCapacityKg(c.capacityKg, loadingLimitPercent) * 1000 >= grams) ?? null
  );
}

export function largestCapacityKg(classes: TruckCapacityClass[]): number {
  return classes.reduce((m, c) => Math.max(m, c.capacityKg), 0);
}
