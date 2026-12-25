import { co2Kg, customerImpactReady, metersToMiles, milesSaved } from "./metrics.ts";
import { optimizeRoute } from "./optimize.ts";
import type { CustomerMetrics } from "./api.ts";
import type { OptimizeInput, RoutingStop, TravelMatrix, Vehicle } from "./types.ts";

const LAUNDRY = new Set(["laundry_pickup", "laundry_return"]);
const RETAIL = new Set(["retail_store_pickup", "retail_dropoff"]);

export interface RouteSustainability {
  driverId: string | null;
  serviceDate: string;
  fixture: boolean;
  combinedMeters: number;
  laundryOnlyMeters: number;
  retailOnlyMeters: number;
  combinedMiles: number;
  laundryOnlyMiles: number;
  retailOnlyMiles: number;
  /** laundry-only miles + retail-only miles - combined miles. A negative figure is kept. */
  milesSaved: number;
  co2Kg: number;
  matrixSource: "mapbox" | "fallback";
  customerMetrics: CustomerMetrics;
  /** Null while WashHQ is the Irvine placeholder. */
  customerMilesSaved: number | null;
  customerCo2Kg: number | null;
}

function miles(meters: number): number {
  return Number(metersToMiles(meters).toFixed(2));
}

function subsetMeters(
  stops: RoutingStop[],
  input: {
    depot: OptimizeInput["depot"];
    vehicle: Vehicle;
    serviceDate: string;
    matrix?: TravelMatrix;
    etaModel?: OptimizeInput["etaModel"];
  },
): { meters: number; matrixSource: "mapbox" | "fallback" } {
  if (stops.length === 0) return { meters: 0, matrixSource: input.matrix?.source ?? "fallback" };
  const plan = optimizeRoute({
    depot: input.depot,
    stops,
    vehicle: input.vehicle,
    serviceDate: input.serviceDate,
    matrix: input.matrix,
    etaModel: input.etaModel,
  });
  return { meters: plan.distanceMeters, matrixSource: plan.matrixSource };
}

/**
 * Miles saved and CO2 for one real driver route versus separate laundry and store trips.
 * Empty stop lists are not routed. Customer figures stay null while WashHQ is a placeholder.
 */
export function routeSustainability(input: {
  driverId?: string | null;
  serviceDate: string;
  stops: RoutingStop[];
  depot: OptimizeInput["depot"];
  vehicle: Vehicle;
  placeholder: boolean;
  fixture?: boolean;
  matrix?: TravelMatrix;
  etaModel?: OptimizeInput["etaModel"];
}): RouteSustainability | null {
  if (input.stops.length === 0) return null;
  const laundry = input.stops.filter((stop) => LAUNDRY.has(stop.kind));
  const retail = input.stops.filter((stop) => RETAIL.has(stop.kind));
  const shared = {
    depot: input.depot,
    vehicle: input.vehicle,
    serviceDate: input.serviceDate,
    matrix: input.matrix,
    etaModel: input.etaModel,
  };
  const combined = subsetMeters(input.stops, shared);
  const laundryOnly = subsetMeters(laundry, shared);
  const retailOnly = subsetMeters(retail, shared);
  const savedMiles = Number(milesSaved(laundryOnly.meters, retailOnly.meters, combined.meters).toFixed(2));
  const co2 = Number(co2Kg(savedMiles).toFixed(2));
  const ready = customerImpactReady(input.placeholder);
  return {
    driverId: input.driverId ?? null,
    serviceDate: input.serviceDate,
    fixture: input.fixture === true,
    combinedMeters: Math.round(combined.meters),
    laundryOnlyMeters: Math.round(laundryOnly.meters),
    retailOnlyMeters: Math.round(retailOnly.meters),
    combinedMiles: miles(combined.meters),
    laundryOnlyMiles: miles(laundryOnly.meters),
    retailOnlyMiles: miles(retailOnly.meters),
    milesSaved: savedMiles,
    co2Kg: co2,
    matrixSource: combined.matrixSource,
    customerMetrics: ready ? "ready" : "coming_soon",
    customerMilesSaved: ready ? savedMiles : null,
    customerCo2Kg: ready ? co2 : null,
  };
}
