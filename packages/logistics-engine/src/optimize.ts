import { isRetailKind, milesBetween } from "@rapidual/utils";
import {
  dropoffWaiting,
  pickupCountByOrder,
  prefersStop,
  resolveCapacity,
  resolveDepot,
  respectsPrecedence,
  validateRoute,
  walkLoad,
} from "./invariants";
import type { DepotEnds, OptimizeInput, OptimizedRoute, SequenceStop } from "./types";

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

export { validateRoute } from "./invariants";

const dist = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => milesBetween(a, b);

function routeDistance(ends: DepotEnds, order: SequenceStop[]): number {
  if (order.length === 0) return 0;
  let total = dist(ends.start, order[0]!);
  for (let i = 0; i < order.length - 1; i++) total += dist(order[i]!, order[i + 1]!);
  total += dist(order[order.length - 1]!, ends.end);
  return total;
}

/**
 * Greedy nearest neighbour from the depot start.
 * A retail drop-off is not eligible until every store pickup for that order
 * (one per retailer) has been placed. Distance ties break by stop id.
 */
function nearestNeighbor(start: DepotEnds["start"], stops: SequenceStop[]): SequenceStop[] {
  const remaining = stops.slice();
  const waiting = pickupCountByOrder(stops);
  const order: SequenceStop[] = [];
  let cur: DepotEnds["start"] = start;
  while (remaining.length) {
    let bestI = -1;
    let bestD = Infinity;
    let bestId = "";
    for (let i = 0; i < remaining.length; i++) {
      const stop = remaining[i]!;
      if (dropoffWaiting(stop, waiting)) continue;
      const d = dist(cur, stop);
      if (bestI < 0 || prefersStop(d, stop.id, bestD, bestId)) {
        bestI = i;
        bestD = d;
        bestId = stop.id;
      }
    }
    if (bestI < 0) {
      // Unreachable for retail precedence (a waiting drop-off still has an eligible pickup).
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

/** 2-opt improvement. A reversal that puts a drop-off before its store pickup is rejected. */
function twoOpt(ends: DepotEnds, initial: SequenceStop[]): SequenceStop[] {
  const required = pickupCountByOrder(initial);
  let best = initial.slice();
  let bestDist = routeDistance(ends, best);
  let improved = true;
  let guard = 0;
  while (improved && guard < 60) {
    improved = false;
    guard++;
    for (let i = 0; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const candidate = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
        if (!respectsPrecedence(candidate, required)) continue;
        const d = routeDistance(ends, candidate);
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

function fillRatio(peak: number, unitsCap: number | null): number | null {
  if (unitsCap == null || unitsCap <= 0) return null;
  return Number(Math.min(1, peak / unitsCap).toFixed(3));
}

export function optimizeManifest(input: OptimizeInput): OptimizedRoute {
  const capacity = resolveCapacity(input);
  const unitsCap = capacity.units ?? null;
  const speed = input.avgSpeedMph ?? 18;
  const service = input.serviceMinutesPerStop ?? 4;
  const ends = resolveDepot(input.depot);

  const sequence = ends ? twoOpt(ends, nearestNeighbor(ends.start, input.stops)) : [];
  const distanceMiles = ends ? routeDistance(ends, sequence) : 0;
  const walked = walkLoad(sequence, capacity);
  const check = validateRoute(sequence, input.stops, {
    depot: ends ?? undefined,
    capacity,
  });
  const durationMinutes = Math.round((distanceMiles / speed) * 60 + service * sequence.length);

  return {
    sequence,
    depot: ends ?? { start: { lat: Number.NaN, lng: Number.NaN }, end: { lat: Number.NaN, lng: Number.NaN } },
    distanceMiles: Number(distanceMiles.toFixed(2)),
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
