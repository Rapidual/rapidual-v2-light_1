/**
 * Published California Prop 22 floor. Used only when engaged seconds and meters
 * were recorded. Missing telemetry returns null rather than a planned guess.
 *
 * 2026: $16.90 minimum wage, $0.37/mile.
 * 2027: $17.40 minimum wage, $0.38/mile.
 * Floor = 120% of minimum wage for engaged time + mile rate.
 */

export interface Prop22Rates {
  year: number;
  minWageCents: number;
  mileCents: number;
}

export function prop22RatesFor(serviceDate: string): Prop22Rates {
  const year = Number(serviceDate.slice(0, 4));
  if (year >= 2027) return { year: 2027, minWageCents: 1740, mileCents: 38 };
  return { year: 2026, minWageCents: 1690, mileCents: 37 };
}

export function prop22FloorCents(
  engagedSeconds: number | null,
  engagedMeters: number | null,
  serviceDate: string,
): number | null {
  if (engagedSeconds == null || engagedMeters == null) return null;
  if (!Number.isFinite(engagedSeconds) || !Number.isFinite(engagedMeters)) return null;
  const rates = prop22RatesFor(serviceDate);
  const seconds = Math.max(0, engagedSeconds);
  const meters = Math.max(0, engagedMeters);
  const wage = (120 * rates.minWageCents * seconds) / (100 * 3600);
  const miles = meters / 1609.344;
  return Math.ceil(wage + rates.mileCents * miles);
}

/** Split a route floor across orders by engaged seconds. Null when the share cannot be measured. */
export function allocateFloorCents(
  routeFloorCents: number | null,
  orderEngagedSeconds: number | null,
  routeEngagedSeconds: number | null,
): number | null {
  if (routeFloorCents == null || orderEngagedSeconds == null || routeEngagedSeconds == null) return null;
  if (routeEngagedSeconds <= 0) return null;
  return Math.round(routeFloorCents * (Math.max(0, orderEngagedSeconds) / routeEngagedSeconds));
}
