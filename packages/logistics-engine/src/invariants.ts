import type { StopKind } from "@rapidual/shared";
import { isRetailKind, stopAddsLoad, stopStartsLoaded } from "@rapidual/utils";
import type {
  CapacityConfig,
  DepotEnds,
  LatLng,
  LegLoad,
  LoadDimension,
  RouteCheck,
  RouteViolation,
  SequenceStop,
  ValidateRouteOptions,
} from "./types";

export interface LoadWalk {
  initialLoad: number;
  initialBags: number;
  initialParcels: number;
  peakLoad: number;
  averageLoad: number;
  loadedLegs: number;
  totalLegs: number;
  profile: LegLoad[];
  violations: RouteViolation[];
}

interface Sample {
  stopId?: string;
  bags: number;
  parcels: number;
  /** "leaving the depot" or "after <id>". */
  where: string;
}

/**
 * A pin the van can drive to. Null, non-finite, out-of-range, 0,0, and a
 * legacy_default source (the old mock WashHQ point kept for audit) are not route points.
 */
export function isRoutableCoordinate(
  lat: number | null | undefined,
  lng: number | null | undefined,
  coordSource?: string | null,
): boolean {
  if (coordSource === "legacy_default") return false;
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

function isDepotEnds(depot: LatLng | DepotEnds): depot is DepotEnds {
  return "start" in depot || "end" in depot;
}

/** A single point is both ends. Out-of-range, non-finite, and 0,0 do not resolve. */
export function resolveDepot(depot: LatLng | DepotEnds | undefined | null): DepotEnds | null {
  if (!depot) return null;
  if (isDepotEnds(depot)) {
    if (!isRoutableCoordinate(depot.start?.lat, depot.start?.lng) || !isRoutableCoordinate(depot.end?.lat, depot.end?.lng)) {
      return null;
    }
    return {
      start: { lat: depot.start.lat, lng: depot.start.lng },
      end: { lat: depot.end.lat, lng: depot.end.lng },
    };
  }
  if (!isRoutableCoordinate(depot.lat, depot.lng)) return null;
  return { start: { lat: depot.lat, lng: depot.lng }, end: { lat: depot.lat, lng: depot.lng } };
}

export function resolveCapacity(input: { capacity?: CapacityConfig; vehicleCapacity?: number }): CapacityConfig {
  const cap = input.capacity;
  return {
    bags: finiteCap(cap?.bags),
    parcels: finiteCap(cap?.parcels),
    units: finiteCap(cap?.units ?? input.vehicleCapacity),
  };
}

function finiteCap(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function compartment(kind: StopKind): "bags" | "parcels" {
  return isRetailKind(kind) ? "parcels" : "bags";
}

/** How many store pickups each retail order still requires before its drop-off. */
export function pickupCountByOrder(stops: SequenceStop[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const stop of stops) {
    if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
      counts.set(stop.retailOrderId, (counts.get(stop.retailOrderId) ?? 0) + 1);
    }
  }
  return counts;
}

/** True when every store pickup for an order sits before that order's drop-off. */
export function respectsPrecedence(order: SequenceStop[], required: Map<string, number>): boolean {
  const seen = new Map<string, number>();
  for (const stop of order) {
    if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
      seen.set(stop.retailOrderId, (seen.get(stop.retailOrderId) ?? 0) + 1);
    } else if (stop.kind === "retail_dropoff" && stop.retailOrderId) {
      if ((seen.get(stop.retailOrderId) ?? 0) < (required.get(stop.retailOrderId) ?? 0)) return false;
    }
  }
  return true;
}

export function dropoffWaiting(stop: SequenceStop, waiting: Map<string, number>): boolean {
  return stop.kind === "retail_dropoff" && !!stop.retailOrderId && (waiting.get(stop.retailOrderId) ?? 0) > 0;
}

/**
 * Strictly closer wins. Equal distance (within 1e-9 miles) keeps the
 * lexicographically smaller stop id so construction does not depend on input order.
 */
export function prefersStop(distance: number, id: string, bestDistance: number, bestId: string): boolean {
  if (distance < bestDistance - 1e-9) return true;
  if (distance > bestDistance + 1e-9) return false;
  return id < bestId;
}

export function walkLoad(order: SequenceStop[], capacity: CapacityConfig): LoadWalk {
  let bags = 0;
  let parcels = 0;
  for (const stop of order) {
    if (!stopStartsLoaded(stop.kind)) continue;
    if (compartment(stop.kind) === "bags") bags += stop.units;
    else parcels += stop.units;
  }

  const initialBags = bags;
  const initialParcels = parcels;
  const samples: Sample[] = [{ bags, parcels, where: "leaving the depot" }];

  for (const stop of order) {
    const which = compartment(stop.kind);
    const next = (which === "bags" ? bags : parcels) + (stopAddsLoad(stop.kind) ? stop.units : -stop.units);
    if (which === "bags") bags = next;
    else parcels = next;
    samples.push({ stopId: stop.id, bags, parcels, where: `after ${stop.id}` });
  }

  let peak = initialBags + initialParcels;
  let legSum = 0;
  let loadedLegs = 0;
  const profile: LegLoad[] = [];
  // The leg into each stop carries the load from the previous sample.
  for (let i = 0; i < order.length; i++) {
    const carried = samples[i]!;
    const carriedUnits = carried.bags + carried.parcels;
    legSum += carriedUnits;
    if (carriedUnits > 0) loadedLegs++;
    const after = samples[i + 1]!;
    const load = after.bags + after.parcels;
    if (load > peak) peak = load;
    profile.push({ afterStopId: order[i]!.id, load, bags: after.bags, parcels: after.parcels });
  }
  const finalUnits = bags + parcels;
  legSum += finalUnits;
  if (finalUnits > 0) loadedLegs++;
  if (finalUnits > peak) peak = finalUnits;

  const totalLegs = order.length + 1;
  const violations: RouteViolation[] = [];
  for (const sample of samples) noteLoad(violations, sample, capacity);

  return {
    initialLoad: initialBags + initialParcels,
    initialBags,
    initialParcels,
    peakLoad: peak,
    averageLoad: totalLegs ? legSum / totalLegs : 0,
    loadedLegs,
    totalLegs,
    profile,
    violations,
  };
}

function noteLoad(violations: RouteViolation[], sample: Sample, capacity: CapacityConfig): void {
  const units = sample.bags + sample.parcels;
  if (sample.bags < 0) violations.push(negative("bags", sample.bags, sample));
  if (sample.parcels < 0) violations.push(negative("parcels", sample.parcels, sample));
  if (capacity.bags != null && sample.bags > capacity.bags) {
    violations.push(over("bags", sample.bags, capacity.bags, sample));
  }
  if (capacity.parcels != null && sample.parcels > capacity.parcels) {
    violations.push(over("parcels", sample.parcels, capacity.parcels, sample));
  }
  if (capacity.units != null && units > capacity.units) {
    violations.push(over("units", units, capacity.units, sample));
  }
}

function negative(dimension: LoadDimension, load: number, sample: Sample): RouteViolation {
  const noun = dimension === "bags" ? "Bag" : "Parcel";
  return {
    code: "negative_load",
    dimension,
    load,
    stopId: sample.stopId,
    message: `${noun} load is ${load} ${sample.where}`,
  };
}

function over(dimension: LoadDimension, load: number, capacity: number, sample: Sample): RouteViolation {
  const noun = dimension === "bags" ? "Bag" : dimension === "parcels" ? "Parcel" : "Combined";
  return {
    code: "over_capacity",
    dimension,
    load,
    capacity,
    stopId: sample.stopId,
    message: `${noun} load ${load} exceeds capacity ${capacity} ${sample.where}`,
  };
}

function visitViolations(route: SequenceStop[], stops: SequenceStop[]): RouteViolation[] {
  const expected = new Map<string, number>();
  for (const stop of stops) expected.set(stop.id, (expected.get(stop.id) ?? 0) + 1);
  const actual = new Map<string, number>();
  for (const stop of route) actual.set(stop.id, (actual.get(stop.id) ?? 0) + 1);

  const ids = [...new Set([...expected.keys(), ...actual.keys()])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const violations: RouteViolation[] = [];
  for (const id of ids) {
    const want = expected.get(id) ?? 0;
    const got = actual.get(id) ?? 0;
    if (want === 1 && got === 1) continue;
    if (got === 0) {
      violations.push({ code: "missing_stop", stopId: id, message: `Stop ${id} is missing from the route` });
    } else if (want === 0) {
      violations.push({ code: "extra_stop", stopId: id, message: `Stop ${id} is not part of this manifest` });
    } else {
      violations.push({
        code: "duplicate_stop",
        stopId: id,
        message: `Stop ${id} is listed ${want} time${want === 1 ? "" : "s"} and visited ${got}`,
      });
    }
  }
  return violations;
}

function precedenceViolations(route: SequenceStop[], stops: SequenceStop[]): RouteViolation[] {
  const required = pickupCountByOrder(stops);
  const seen = new Map<string, number>();
  const violations: RouteViolation[] = [];
  for (const stop of route) {
    if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
      seen.set(stop.retailOrderId, (seen.get(stop.retailOrderId) ?? 0) + 1);
    }
    if (stop.kind !== "retail_dropoff" || !stop.retailOrderId) continue;
    const need = required.get(stop.retailOrderId) ?? 0;
    const got = seen.get(stop.retailOrderId) ?? 0;
    if (got >= need) continue;
    violations.push({
      code: "precedence",
      stopId: stop.id,
      retailOrderId: stop.retailOrderId,
      message: `Drop-off ${stop.id} is before a store pickup for retail order ${stop.retailOrderId} (${got} of ${need} pickups done)`,
    });
  }
  return violations;
}

/**
 * Invariants for one driver tour:
 * each stop once, every store pickup before the linked drop-off, loads never
 * negative or over the supplied capacity, and the tour starts and ends at the
 * supplied depot. Depot coordinates are not assumed.
 */
export function validateRoute(route: SequenceStop[], stops: SequenceStop[], opts: ValidateRouteOptions = {}): RouteCheck {
  const violations: RouteViolation[] = [];
  if (opts.depot != null && !resolveDepot(opts.depot)) {
    violations.push({
      code: "depot",
      message: "Depot start and end must be finite, inside lat [-90, 90] and lng [-180, 180], and not 0,0. No depot point is assumed.",
    });
  }
  violations.push(...visitViolations(route, stops));
  violations.push(...precedenceViolations(route, stops));
  violations.push(...walkLoad(route, resolveCapacity({ capacity: opts.capacity })).violations);
  return { ok: violations.length === 0, violations };
}
