/**
 * Pre-checkout pickup quote. Customer minutes come only from a Mapbox Matrix
 * result. The fallback matrix is never turned into an ETA.
 */
import { milesBetween } from "./geo.ts";
import type { LatLng, TravelMatrix } from "./types.ts";

/** Same freshness dispatch uses before a driver can be offered a job. */
export const QUOTE_DRIVER_FIX_MAX_AGE_MS = 90_000;
/** Matrix accepts at most 25 coordinates. One is the customer pin. */
export const QUOTE_DRIVER_CANDIDATE_CAP = 24;
export const ON_DEMAND_OPENS = "00:00";
export const ON_DEMAND_CLOSES = "24:00";
export const SCHEDULED_START = "00:00";
export const SCHEDULED_END = "24:00";
export const SCHEDULED_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

export type PickupEtaReason =
  | "mapbox"
  | "no_driver"
  | "no_live_eta"
  | "area"
  | "closed_date"
  | "hours"
  | "off"
  | "no_pin";

export interface QuoteDriverFix {
  id: string;
  lat: number;
  lng: number;
}

export interface LivePickupEta {
  pickupEtaMin: number | null;
  pickupEtaSeconds: number | null;
  pickupEtaMeters: number | null;
  pickupEtaSource: "mapbox" | null;
  pickupEtaReason: PickupEtaReason;
  pickupEtaBasis: "nearest_online_driver" | null;
}

const NO_ETA: Omit<LivePickupEta, "pickupEtaReason"> = {
  pickupEtaMin: null,
  pickupEtaSeconds: null,
  pickupEtaMeters: null,
  pickupEtaSource: null,
  pickupEtaBasis: null,
};

export function missingPickupEta(reason: Exclude<PickupEtaReason, "mapbox">): LivePickupEta {
  return { ...NO_ETA, pickupEtaReason: reason };
}

/** Straight-line rank only. The quoted minutes still come from Mapbox. */
export function nearestQuoteDrivers(
  customer: LatLng,
  drivers: QuoteDriverFix[],
  cap = QUOTE_DRIVER_CANDIDATE_CAP,
): QuoteDriverFix[] {
  return [...drivers]
    .filter((driver) => Number.isFinite(driver.lat) && Number.isFinite(driver.lng))
    .sort((a, b) => milesBetween(customer, a) - milesBetween(customer, b) || a.id.localeCompare(b.id))
    .slice(0, cap);
}

function finitePositive(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Soonest Mapbox drive from an online driver to the customer pin.
 * Returns null minutes unless the matrix source is mapbox.
 */
export function livePickupEtaFromMatrix(
  matrix: TravelMatrix,
  customerId: string,
  driverIds: string[],
): LivePickupEta {
  if (matrix.source !== "mapbox") return missingPickupEta("no_live_eta");
  const customerIndex = matrix.ids.indexOf(customerId);
  if (customerIndex < 0) return missingPickupEta("no_live_eta");

  let bestSeconds: number | null = null;
  let bestMeters: number | null = null;
  for (const driverId of driverIds) {
    const driverIndex = matrix.ids.indexOf(driverId);
    if (driverIndex < 0) continue;
    const seconds = finitePositive(matrix.durationSec[driverIndex]?.[customerIndex]);
    const meters = finitePositive(matrix.distanceM[driverIndex]?.[customerIndex]);
    if (seconds == null || meters == null) continue;
    if (bestSeconds == null || seconds < bestSeconds) {
      bestSeconds = seconds;
      bestMeters = meters;
    }
  }
  if (bestSeconds == null || bestMeters == null) return missingPickupEta("no_live_eta");
  return {
    pickupEtaMin: Math.ceil(bestSeconds / 60),
    pickupEtaSeconds: Math.round(bestSeconds),
    pickupEtaMeters: Math.round(bestMeters),
    pickupEtaSource: "mapbox",
    pickupEtaReason: "mapbox",
    pickupEtaBasis: "nearest_online_driver",
  };
}

export function quoteEtaSkipReason(input: {
  inPilotArea: boolean;
  hasPin: boolean;
  closedFor: string | null;
  onDemandReason: string | null;
}): Exclude<PickupEtaReason, "mapbox" | "no_driver" | "no_live_eta"> | null {
  if (!input.hasPin) return "no_pin";
  if (!input.inPilotArea) return "area";
  if (input.closedFor) return "closed_date";
  if (input.onDemandReason === "hours") return "hours";
  if (input.onDemandReason === "area") return "area";
  if (input.onDemandReason === "closed_date") return "closed_date";
  return null;
}
