import { CO2_G_PER_VEHICLE_MILE, METERS_PER_MILE } from "./constants.ts";
import type { DayScore, ReplayReport, RoutePlan } from "./types.ts";


export function metersToMiles(meters: number): number {
  return meters / METERS_PER_MILE;
}

/**
 * Miles saved on a dual day:
 *   laundry_only_miles + retail_only_miles - combined_miles
 * CO2 kg = miles_saved * co2_g_per_vehicle_mile / 1000
 * Customer-facing values stay unpublished while WashHQ is a placeholder.
 */
export function milesSaved(laundryOnlyM: number, retailOnlyM: number, combinedM: number): number {
  return metersToMiles(laundryOnlyM + retailOnlyM - combinedM);
}

export function co2Kg(miles: number, gramsPerMile = CO2_G_PER_VEHICLE_MILE): number {
  return (miles * gramsPerMile) / 1000;
}

export function scorePlan(plan: RoutePlan): DayScore {
  const hours = plan.durationSeconds / 3600;
  const stops = plan.sequence.filter((stop) => stop.kind !== "depot_unload").length;
  const timed = plan.onTimeStops + plan.lateStops;
  return {
    distanceMeters: plan.distanceMeters,
    miles: Number(metersToMiles(plan.distanceMeters).toFixed(2)),
    stops,
    hours: Number(hours.toFixed(3)),
    stopsPerHour: hours > 0 ? Number((stops / hours).toFixed(2)) : 0,
    onTimePct: timed > 0 ? Number(((plan.onTimeStops / timed) * 100).toFixed(1)) : 100,
    onTimeStops: plan.onTimeStops,
    lateStops: plan.lateStops,
  };
}

export function compareReplay(
  serviceDate: string,
  optimized: RoutePlan,
  naive: RoutePlan,
  source: ReplayReport["source"] = "supplied",
): ReplayReport {
  const optimizedScore = scorePlan(optimized);
  const naiveScore = scorePlan(naive);
  return {
    serviceDate,
    optimized: optimizedScore,
    naive: naiveScore,
    milesSaved: Number((naiveScore.miles - optimizedScore.miles).toFixed(2)),
    source,
    fixture: source === "fixture",
  };
}

/** Sum driver-day scores into one service-date score. Hours add across drivers. */
export function combineDayScores(scores: DayScore[]): DayScore {
  const distanceMeters = scores.reduce((sum, row) => sum + row.distanceMeters, 0);
  const stops = scores.reduce((sum, row) => sum + row.stops, 0);
  const hours = scores.reduce((sum, row) => sum + row.hours, 0);
  const lateStops = scores.reduce((sum, row) => sum + row.lateStops, 0);
  const onTimeStops = scores.reduce((sum, row) => sum + row.onTimeStops, 0);
  const timed = onTimeStops + lateStops;
  return {
    distanceMeters,
    miles: Number(metersToMiles(distanceMeters).toFixed(2)),
    stops,
    hours: Number(hours.toFixed(3)),
    stopsPerHour: hours > 0 ? Number((stops / hours).toFixed(2)) : 0,
    onTimePct: timed > 0 ? Number(((onTimeStops / timed) * 100).toFixed(1)) : 100,
    onTimeStops,
    lateStops,
  };
}

export function customerImpactReady(isPlaceholder: boolean): boolean {
  return !isPlaceholder;
}
