import { isRetailKind, milesBetween } from "@rapidual/utils";
import {
  dropoffWaiting,
  isRoutableCoordinate,
  pickupCountByOrder,
  prefersStop,
  resolveCapacity,
  resolveDepot,
  respectsPrecedence,
  validateRoute,
  walkLoad,
} from "./invariants";
import type { DepotEnds, LatLng, OptimizeInput, OptimizedRoute, SequenceStop } from "./types";

export type {
  CapacityConfig,
  DepotEnds,
  LatLng,
  LegLoad,
  OptimizeInput,
  OptimizedRoute,
  RouteCheck,
  RouteViolation,
  RouteViolationCode,
  SequenceStop,
  ValidateRouteOptions,
} from "./types";

export { isRoutableCoordinate, validateRoute } from "./invariants";

type PlacedStop = SequenceStop & LatLng;

const dist = (a: LatLng, b: LatLng) => milesBetween(a, b);

function isPlaced(stop: SequenceStop): stop is PlacedStop {
  return isRoutableCoordinate(stop.lat, stop.lng, stop.coordSource);
}

/** Closed tour when a depot is known. Otherwise the hops between real stops only. */
function tourDistance(ends: DepotEnds | null, order: PlacedStop[]): number {
  if (order.length === 0) return 0;
  let total = ends ? dist(ends.start, order[0]!) : 0;
  for (let i = 0; i < order.length - 1; i++) total += dist(order[i]!, order[i + 1]!);
  if (ends) total += dist(order[order.length - 1]!, ends.end);
  return total;
}

/**
 * Nearest neighbour. A retail drop-off waits until every routable store pickup
 * for that order is placed. With no depot, the first stop is the eligible one
 * with the lowest id. Distance ties break by stop id.
 */
function nearestNeighbor(start: LatLng | null, stops: PlacedStop[]): PlacedStop[] {
  const remaining = stops.slice();
  const waiting = pickupCountByOrder(stops);
  const order: PlacedStop[] = [];
  let cur: LatLng | null = start;
  while (remaining.length) {
    let bestI = -1;
    let bestD = Infinity;
    let bestId = "";
    for (let i = 0; i < remaining.length; i++) {
      const stop = remaining[i]!;
      if (dropoffWaiting(stop, waiting)) continue;
      if (cur == null) {
        if (bestI < 0 || stop.id < bestId) {
          bestI = i;
          bestId = stop.id;
        }
        continue;
      }
      const d = dist(cur, stop);
      if (bestI < 0 || prefersStop(d, stop.id, bestD, bestId)) {
        bestI = i;
        bestD = d;
        bestId = stop.id;
      }
    }
    if (bestI < 0) {
      bestI = 0;
      for (let i = 1; i < remaining.length; i++) {
        if (remaining[i]!.id < remaining[bestI]!.id) bestI = i;
      }
    }
    const next = remaining.splice(bestI, 1)[0]!;
    if (next.kind === "retail_store_pickup" && next.retailOrderId) {
      const left = (waiting.get(next.retailOrderId) ?? 1) - 1;
      if (left <= 0) waiting.delete(next.retailOrderId);
      else waiting.set(next.retailOrderId, left);
    }
    order.push(next);
    cur = next;
  }
  return order;
}

/** 2-opt. A reversal that puts a drop-off before its store pickup is rejected. */
function twoOpt(ends: DepotEnds | null, initial: PlacedStop[]): PlacedStop[] {
  const required = pickupCountByOrder(initial);
  let best = initial.slice();
  let bestDist = tourDistance(ends, best);
  let improved = true;
  let guard = 0;
  while (improved && guard < 60) {
    improved = false;
    guard++;
    for (let i = 0; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const candidate = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
        if (!respectsPrecedence(candidate, required)) continue;
        const d = tourDistance(ends, candidate);
        if (d + 1e-9 < bestDist) {
          best = candidate;
          bestDist = d;
          improved = true;
        }
      }
    }
  }
  return best;
}

function byId(a: SequenceStop, b: SequenceStop): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Display order. Unroutable stops stay on the list (address only) and never
 * enter the mileage. A drop-off still cannot appear before its store pickups.
 */
function displayOrder(placed: PlacedStop[], unroutable: SequenceStop[], all: SequenceStop[]): SequenceStop[] {
  const pending = new Map(unroutable.map((stop) => [stop.id, stop]));
  const required = pickupCountByOrder(all);
  const seenPickups = new Map<string, number>();
  const emitted = new Set<string>();
  const out: SequenceStop[] = [];

  const note = (stop: SequenceStop) => {
    if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
      seenPickups.set(stop.retailOrderId, (seenPickups.get(stop.retailOrderId) ?? 0) + 1);
    }
  };
  const emit = (stop: SequenceStop) => {
    if (emitted.has(stop.id)) return;
    emitted.add(stop.id);
    pending.delete(stop.id);
    note(stop);
    out.push(stop);
  };
  const pickupsWaiting = (retailOrderId: string) =>
    [...pending.values()]
      .filter((stop) => stop.kind === "retail_store_pickup" && stop.retailOrderId === retailOrderId)
      .sort(byId);

  for (const stop of placed) {
    if (stop.kind === "retail_dropoff" && stop.retailOrderId) {
      for (const pickup of pickupsWaiting(stop.retailOrderId)) emit(pickup);
    }
    emit(stop);
  }

  while (pending.size) {
    let best: SequenceStop | null = null;
    for (const stop of pending.values()) {
      if (stop.kind === "retail_dropoff" && stop.retailOrderId) {
        const need = required.get(stop.retailOrderId) ?? 0;
        if ((seenPickups.get(stop.retailOrderId) ?? 0) < need) continue;
      }
      if (!best || stop.id < best.id) best = stop;
    }
    if (!best) best = [...pending.values()].sort(byId)[0]!;
    emit(best);
  }
  return out;
}

function fillRatio(peak: number, unitsCap: number | null): number | null {
  if (unitsCap == null || unitsCap <= 0) return null;
  return Number(Math.min(1, peak / unitsCap).toFixed(3));
}

export function optimizeManifest(input: OptimizeInput): OptimizedRoute {
  const capacity = resolveCapacity(input);
  const unitsCap = capacity.units ?? null;
  const speed = input.avgSpeedMph ?? 18;
  const service = input.serviceMinutesPerStop ?? 4;
  const ends = input.depot == null ? null : resolveDepot(input.depot);

  const placed = input.stops.filter(isPlaced);
  const unroutable = input.stops.filter((stop) => !isPlaced(stop));
  const placedOrder = twoOpt(ends, nearestNeighbor(ends ? ends.start : null, placed));
  const sequence = displayOrder(placedOrder, unroutable, input.stops);
  const miles = tourDistance(ends, placedOrder);
  const walked = walkLoad(sequence, capacity);
  const check = validateRoute(sequence, input.stops, {
    depot: input.depot == null ? undefined : input.depot,
    capacity,
  });
  const durationMinutes = Math.round((miles / speed) * 60 + service * placedOrder.length);

  return {
    sequence,
    depot: ends,
    distanceMiles: Number(miles.toFixed(2)),
    durationMinutes,
    initialLoad: walked.initialLoad,
    peakLoad: walked.peakLoad,
    capacity: unitsCap,
    capacityBags: capacity.bags ?? null,
    capacityParcels: capacity.parcels ?? null,
    fill: fillRatio(walked.peakLoad, unitsCap),
    utilization: Number(Math.min(0.99, walked.peakLoad ? walked.averageLoad / walked.peakLoad : 0).toFixed(3)),
    loadedLegRatio: Number((walked.totalLegs ? walked.loadedLegs / walked.totalLegs : 0).toFixed(3)),
    feasible: check.ok,
    violations: check.violations,
    laundryLegs: sequence.filter((s) => !isRetailKind(s.kind)).length,
    parcelLegs: sequence.filter((s) => isRetailKind(s.kind)).length,
    loadProfile: walked.profile,
  };
}
