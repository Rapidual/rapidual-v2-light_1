import { storeOrderKey } from "./constraints.ts";
import { co2Kg, customerImpactReady, metersToMiles } from "./metrics.ts";
import { optimizeRoute } from "./optimize.ts";
import type { CustomerMetrics } from "./api.ts";
import type { OptimizeInput, RoutingStop, TravelMatrix, Vehicle } from "./types.ts";

/** Reconstructable formula. saved_m = solo_m - attributed_m on every order row. */
export const CARBON_FORMULA = "solo_minus_corouted_share.v1" as const;
/** Combined meters are split in proportion to each order's solo-trip meters. */
export const CARBON_ALLOCATION = "solo_share" as const;

export type CarbonOrderKind = "laundry" | "retail" | "shop";

export interface CarbonOrderShare {
  orderKey: string;
  kind: CarbonOrderKind;
  orderId: string;
  stopIds: string[];
  /** Depot to this order's stops and back, planned alone. */
  soloMeters: number;
  /** This order's share of the co-routed driver-day meters. */
  attributedMeters: number;
  /** soloMeters - attributedMeters. A negative figure is kept. */
  savedMeters: number;
  soloMiles: number;
  attributedMiles: number;
  milesSaved: number;
  co2Kg: number;
}

export interface CarbonTelemetry {
  driverId: string | null;
  serviceDate: string;
  fixture: boolean;
  formula: typeof CARBON_FORMULA;
  allocation: typeof CARBON_ALLOCATION;
  combinedMeters: number;
  soloMeters: number;
  savedMeters: number;
  combinedMiles: number;
  soloMiles: number;
  milesSaved: number;
  co2Kg: number;
  matrixSource: "mapbox" | "fallback";
  orders: CarbonOrderShare[];
  customerMetrics: CustomerMetrics;
  /** Null while WashHQ is a placeholder or the telemetry switch is off. */
  customerMilesSaved: number | null;
  customerCo2Kg: number | null;
}

function miles(meters: number): number {
  return Number(metersToMiles(meters).toFixed(2));
}

export function carbonOrderKey(stop: RoutingStop): string | null {
  const store = storeOrderKey(stop);
  if (store) return store;
  if (stop.orderId) return `laundry:${stop.orderId}`;
  return null;
}

function kindOf(orderKey: string): CarbonOrderKind {
  if (orderKey.startsWith("shop:")) return "shop";
  if (orderKey.startsWith("retail:")) return "retail";
  return "laundry";
}

function idOf(orderKey: string): string {
  const cut = orderKey.indexOf(":");
  return cut >= 0 ? orderKey.slice(cut + 1) : orderKey;
}

function routeMeters(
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
  return { meters: Math.round(plan.distanceMeters), matrixSource: plan.matrixSource };
}

/**
 * Split combined meters across orders in proportion to solo-trip meters.
 * The last order takes the remainder so the shares add back to combined.
 */
export function allocateSoloShare(
  combinedMeters: number,
  solos: { orderKey: string; soloMeters: number }[],
): Map<string, number> {
  const shares = new Map<string, number>();
  if (solos.length === 0) return shares;
  const ordered = solos.slice().sort((a, b) => (a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0));
  const soloTotal = ordered.reduce((sum, row) => sum + row.soloMeters, 0);
  if (soloTotal <= 0) {
    for (const row of ordered) shares.set(row.orderKey, 0);
    return shares;
  }
  let assigned = 0;
  for (let i = 0; i < ordered.length; i++) {
    const row = ordered[i]!;
    if (i === ordered.length - 1) {
      shares.set(row.orderKey, combinedMeters - assigned);
    } else {
      const part = Math.round((combinedMeters * row.soloMeters) / soloTotal);
      shares.set(row.orderKey, part);
      assigned += part;
    }
  }
  return shares;
}

/** Customer miles and CO2 publish only when WashHQ is confirmed and the switch is on. */
export function customerCarbonReady(placeholder: boolean, enabled: boolean): boolean {
  return enabled && customerImpactReady(placeholder);
}

/**
 * Miles saved and CO2 for one real driver-day: co-routed multi-stop meters
 * versus the sum of solo-trip meters, allocated per order.
 * Empty stop lists are not routed. Customer figures stay null while WashHQ is
 * a placeholder or the telemetry switch is off.
 */
export function carbonTelemetry(input: {
  driverId?: string | null;
  serviceDate: string;
  stops: RoutingStop[];
  depot: OptimizeInput["depot"];
  vehicle: Vehicle;
  placeholder: boolean;
  enabled?: boolean;
  fixture?: boolean;
  matrix?: TravelMatrix;
  etaModel?: OptimizeInput["etaModel"];
}): CarbonTelemetry | null {
  if (input.stops.length === 0) return null;
  const shared = {
    depot: input.depot,
    vehicle: input.vehicle,
    serviceDate: input.serviceDate,
    matrix: input.matrix,
    etaModel: input.etaModel,
  };
  const combined = routeMeters(input.stops, shared);
  const groups = new Map<string, RoutingStop[]>();
  for (const stop of input.stops) {
    const key = carbonOrderKey(stop);
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push(stop);
    groups.set(key, list);
  }
  const solos: { orderKey: string; soloMeters: number; stopIds: string[] }[] = [];
  for (const [orderKey, stops] of groups) {
    const solo = routeMeters(stops, shared);
    solos.push({
      orderKey,
      soloMeters: solo.meters,
      stopIds: stops.map((stop) => stop.id).sort(),
    });
  }
  const shares = allocateSoloShare(combined.meters, solos);
  const orders: CarbonOrderShare[] = solos
    .slice()
    .sort((a, b) => (a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0))
    .map((row) => {
      const attributedMeters = shares.get(row.orderKey) ?? 0;
      const savedMeters = row.soloMeters - attributedMeters;
      const milesSaved = Number(metersToMiles(savedMeters).toFixed(2));
      return {
        orderKey: row.orderKey,
        kind: kindOf(row.orderKey),
        orderId: idOf(row.orderKey),
        stopIds: row.stopIds,
        soloMeters: row.soloMeters,
        attributedMeters,
        savedMeters,
        soloMiles: miles(row.soloMeters),
        attributedMiles: miles(attributedMeters),
        milesSaved,
        co2Kg: Number(co2Kg(milesSaved).toFixed(2)),
      };
    });
  const soloMeters = orders.reduce((sum, row) => sum + row.soloMeters, 0);
  const savedMeters = soloMeters - combined.meters;
  const milesSaved = Number(metersToMiles(savedMeters).toFixed(2));
  const co2 = Number(co2Kg(milesSaved).toFixed(2));
  const ready = customerCarbonReady(input.placeholder, input.enabled === true);
  return {
    driverId: input.driverId ?? null,
    serviceDate: input.serviceDate,
    fixture: input.fixture === true,
    formula: CARBON_FORMULA,
    allocation: CARBON_ALLOCATION,
    combinedMeters: combined.meters,
    soloMeters,
    savedMeters,
    combinedMiles: miles(combined.meters),
    soloMiles: miles(soloMeters),
    milesSaved,
    co2Kg: co2,
    matrixSource: combined.matrixSource,
    orders,
    customerMetrics: ready ? "ready" : "coming_soon",
    customerMilesSaved: ready ? milesSaved : null,
    customerCo2Kg: ready ? co2 : null,
  };
}
