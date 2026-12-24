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
    lateStops: plan.lateStops,
  };
}

export function compareReplay(serviceDate: string, optimized: RoutePlan, naive: RoutePlan): ReplayReport {
  return { serviceDate, optimized: scorePlan(optimized), naive: scorePlan(naive) };
}

export function customerImpactReady(isPlaceholder: boolean): boolean {
  return !isPlaceholder;
}
