import { HEAD_HOME_MAX_DETOUR_MILES, HEAD_HOME_WINDOW_MIN } from "./constants.ts";
import { milesBetween } from "./geo.ts";
import type { LatLng, RoutingStop, Vehicle } from "./types.ts";

export interface HeadHomeDriver {
  driverId: string;
  vehicle: Vehicle;
  origin: LatLng;
  home?: LatLng;
}

export interface HeadHomeMatch {
  driverId: string;
  stopId: string;
  detourMiles: number;
  homeMiles: number;
}

export interface HeadHomeResult {
  enabled: boolean;
  matches: HeadHomeMatch[];
  unmatchedStopIds: string[];
}

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function inHeadHomeWindow(nowMin: number, shiftEndMin: number): boolean {
  return nowMin + 1e-6 >= shiftEndMin - HEAD_HOME_WINDOW_MIN && nowMin - 1e-6 <= shiftEndMin;
}

function detourMiles(origin: LatLng, stop: LatLng, home: LatLng): number {
  return milesBetween(origin, stop) + milesBetween(stop, home) - milesBetween(origin, home);
}

/**
 * In the last 30 minutes of a shift, match remaining stops that sit on the
 * way home. A stop whose detour is too long, or that cannot finish before
 * shift end, stays unmatched.
 */
export function matchHeadHomeStops(input: {
  nowMin: number;
  drivers: HeadHomeDriver[];
  stops: RoutingStop[];
}): HeadHomeResult {
  const matches: HeadHomeMatch[] = [];
  const taken = new Set<string>();
  const drivers = input.drivers.slice().sort((a, b) => byId(a.driverId, b.driverId));
  const stops = input.stops.slice().sort((a, b) => byId(a.id, b.id));

  for (const stop of stops) {
    let best: HeadHomeMatch | null = null;
    for (const driver of drivers) {
      const home = driver.home ?? driver.vehicle.home;
      if (!home) continue;
      if (!inHeadHomeWindow(input.nowMin, driver.vehicle.shiftEndMin)) continue;
      const extra = detourMiles(driver.origin, stop, home);
      if (extra - 1e-6 > HEAD_HOME_MAX_DETOUR_MILES) continue;
      const homeMiles = milesBetween(stop, home);
      const finishGuess = input.nowMin + (milesBetween(driver.origin, stop) + homeMiles) * 1.3 / 18 * 60 + 4;
      if (finishGuess - 1e-6 > driver.vehicle.shiftEndMin) continue;
      const candidate = {
        driverId: driver.driverId,
        stopId: stop.id,
        detourMiles: Number(extra.toFixed(2)),
        homeMiles: Number(homeMiles.toFixed(2)),
      };
      if (
        !best
        || candidate.detourMiles < best.detourMiles - 1e-6
        || (Math.abs(candidate.detourMiles - best.detourMiles) <= 1e-6 && candidate.driverId < best.driverId)
      ) {
        best = candidate;
      }
    }
    if (best && !taken.has(best.driverId)) {
      matches.push(best);
      taken.add(best.driverId);
    }
  }

  const matched = new Set(matches.map((row) => row.stopId));
  return {
    enabled: true,
    matches,
    unmatchedStopIds: stops.filter((stop) => !matched.has(stop.id)).map((stop) => stop.id),
  };
}

/** Stops whose window reaches into the last 30 minutes of the shift. */
export function lastWindowStops(stops: RoutingStop[], shiftEndMin: number): RoutingStop[] {
  const start = shiftEndMin - HEAD_HOME_WINDOW_MIN;
  return stops.filter((stop) => {
    if (stop.windowStartMin != null && stop.windowStartMin + 1e-6 >= start) return true;
    if (stop.windowEndMin != null && stop.windowEndMin + 1e-6 >= start && (stop.windowStartMin ?? 0) >= start - 60) {
      return stop.windowStartMin == null || stop.windowStartMin >= start - 30;
    }
    return false;
  });
}
