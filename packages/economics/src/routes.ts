import type { CombinedRouteReport, RouteDayFacts, SustainabilityFacts } from "./types.ts";

function realWashhq(facts: SustainabilityFacts): boolean {
  return facts.washhqConfirmed
    && facts.washhqLat != null
    && facts.washhqLng != null
    && Number.isFinite(facts.washhqLat)
    && Number.isFinite(facts.washhqLng)
    && facts.depotPlaceholder !== true;
}

function realTelemetry(facts: SustainabilityFacts): boolean {
  return facts.telemetryPresent
    && facts.matrixSource === "mapbox"
    && facts.milesSaved != null
    && facts.co2Kg != null
    && Number.isFinite(facts.milesSaved)
    && Number.isFinite(facts.co2Kg);
}

/**
 * Combined-route density from hosted stops and shifts.
 * Miles and CO2 stay coming_soon / null unless WashHQ is the real origin and
 * Mapbox telemetry is stored. Placeholder or fallback measurements never publish.
 */
export function scoreCombinedRoutes(
  days: RouteDayFacts[],
  sustainability: SustainabilityFacts,
): CombinedRouteReport {
  const missingInputs: string[] = [];
  const withStops = days.filter((day) => day.laundryStops + day.retailStops > 0);
  const combined = withStops.filter((day) => day.laundryStops > 0 && day.retailStops > 0);
  const solo = withStops.filter((day) => day.laundryStops === 0 || day.retailStops === 0);
  const hoursKnown = withStops.filter((day) => day.shiftSeconds != null && day.shiftSeconds > 0);
  const drops = hoursKnown.reduce((sum, day) => sum + day.completedDrops, 0);
  const hours = hoursKnown.reduce((sum, day) => sum + (day.shiftSeconds ?? 0) / 3600, 0);

  if (withStops.length === 0) missingInputs.push("hosted_stops");
  if (hoursKnown.length === 0) missingInputs.push("driver_shift_hours");

  const originReady = realWashhq(sustainability);
  const telemetryReady = originReady && realTelemetry(sustainability);
  if (!originReady) missingInputs.push("washhq_origin");
  if (originReady && !realTelemetry(sustainability)) missingInputs.push("route_telemetry");

  return {
    driverDays: withStops.length,
    combinedDriverDays: combined.length,
    soloDriverDays: solo.length,
    combinedRouteShare: withStops.length > 0 ? Number((combined.length / withStops.length).toFixed(4)) : null,
    dropsPerDriverHour: hours > 0 ? Number((drops / hours).toFixed(4)) : null,
    milesSaved: telemetryReady ? sustainability.milesSaved : null,
    co2GramsSaved: telemetryReady ? Math.round((sustainability.co2Kg ?? 0) * 1000) : null,
    co2Status: telemetryReady ? "ready" : "coming_soon",
    missingInputs: [...new Set(missingInputs)].sort(),
  };
}
