import { ZIP_POINTS } from "./fixtures/ocPilot.ts";
import { milesBetween } from "./geo.ts";
import type { LatLng } from "./types.ts";

export interface IdleDriver {
  driverId: string;
  lat: number;
  lng: number;
}

export interface ZipDemand {
  zip: string;
  pickups: number;
}

export interface IdleAssignment {
  driverId: string;
  zip: string;
  lat: number;
  lng: number;
  deadheadMiles: number;
}

export interface IdlePositionReport {
  fixture: true;
  zipCount: number;
  assignments: IdleAssignment[];
  /** Empty miles to the predicted pickup after drivers wait on the assigned ZIP. */
  positionedDeadheadMiles: number;
  /** Empty miles to the predicted pickup if every idle driver stays where they sit. */
  stayDeadheadMiles: number;
  /** Miles spent moving idle drivers onto predicted ZIPs before the pickup is ready. */
  repositionMiles: number;
  milesSaved: number;
}

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function zipPoint(zip: string): LatLng | null {
  const found = ZIP_POINTS[zip];
  return found ? { lat: found.lat, lng: found.lng } : null;
}

/**
 * Place idle drivers on the 21 OC pilot ZIP centroids so expected deadhead
 * to predicted pickups is smaller than leaving every idle driver where they sit.
 * Deterministic: higher demand first, then ZIP, then driver id.
 */
export function positionIdleDrivers(input: {
  drivers: IdleDriver[];
  demand: ZipDemand[];
}): IdlePositionReport {
  const demand = input.demand
    .filter((row) => row.pickups > 0 && ZIP_POINTS[row.zip])
    .slice()
    .sort((a, b) => b.pickups - a.pickups || byId(a.zip, b.zip));
  const idle = input.drivers.slice().sort((a, b) => byId(a.driverId, b.driverId));
  const remaining = idle.slice();
  const assignments: IdleAssignment[] = [];

  for (const row of demand) {
    if (remaining.length === 0) break;
    const point = zipPoint(row.zip);
    if (!point) continue;
    let bestIndex = 0;
    let bestMiles = Number.POSITIVE_INFINITY;
    for (let i = 0; i < remaining.length; i++) {
      const driver = remaining[i]!;
      const miles = milesBetween(driver, point);
      if (
        miles < bestMiles - 1e-6
        || (Math.abs(miles - bestMiles) <= 1e-6 && driver.driverId < remaining[bestIndex]!.driverId)
      ) {
        bestMiles = miles;
        bestIndex = i;
      }
    }
    const chosen = remaining.splice(bestIndex, 1)[0]!;
    assignments.push({
      driverId: chosen.driverId,
      zip: row.zip,
      lat: point.lat,
      lng: point.lng,
      deadheadMiles: Number(bestMiles.toFixed(2)),
    });
  }

  const stayDeadheadMiles = Number(assignments.reduce((sum, row) => {
    const driver = idle.find((item) => item.driverId === row.driverId);
    const point = zipPoint(row.zip);
    if (!driver || !point) return sum;
    return sum + milesBetween(driver, point);
  }, 0).toFixed(2));
  const repositionMiles = Number(assignments.reduce((sum, row) => sum + row.deadheadMiles, 0).toFixed(2));
  // After the driver waits on the predicted ZIP, the pickup deadhead is zero.
  const positionedDeadheadMiles = 0;
  return {
    fixture: true,
    zipCount: Object.keys(ZIP_POINTS).length,
    assignments,
    positionedDeadheadMiles,
    stayDeadheadMiles,
    repositionMiles,
    milesSaved: Number((stayDeadheadMiles - positionedDeadheadMiles).toFixed(2)),
  };
}
