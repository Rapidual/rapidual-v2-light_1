import { INSERTION_MAX_ADDED_MINUTES, METERS_PER_MILE } from "./constants.ts";
import { dropWaiting, isLocked, precedenceOk, storeCounts } from "./constraints.ts";
import { applyDriveModel, applyServiceModel, type EtaModel } from "./eta.ts";
import { fallbackMatrix } from "./geo.ts";
import { evaluateOrder } from "./optimize.ts";
import type {
  InsertionCandidate,
  LiveRoute,
  RankedOffer,
  RoutingStop,
  TravelMatrix,
} from "./types.ts";

export interface InsertionRequest {
  enabled: boolean;
  candidate: InsertionCandidate;
  routes: LiveRoute[];
  maxAddedMinutes?: number;
  etaModel?: EtaModel | null;
  /** Travel matrix keyed by driver id. Missing or incomplete matrices use the fallback. */
  matrices?: Record<string, TravelMatrix>;
}

export interface InsertionResult {
  enabled: boolean;
  offers: RankedOffer[];
  reason: string;
}

function byId(a: RoutingStop, b: RoutingStop): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function tightness(stop: RoutingStop): number {
  return stop.windowEndMin ?? 24 * 60;
}

function risk(plan: { lateStops: number; onTimeStops: number; sequence: { lateMin: number }[] }): number {
  const windowed = plan.lateStops + plan.onTimeStops;
  const lateMin = plan.sequence.reduce((sum, stop) => sum + stop.lateMin, 0);
  const lateShare = windowed === 0 ? 0 : plan.lateStops / windowed;
  return Math.min(1, lateShare + lateMin / 60);
}

/** 1 when the insertion adds no meters. One extra mile halves it. Higher is more efficient. */
export function routeEfficiency(addedMeters: number): number {
  const miles = Math.max(0, addedMeters) / METERS_PER_MILE;
  return 1 / (1 + miles);
}

/**
 * Lower is better. Added minutes count as themselves.
 * A full on-time miss, or a fully inefficient detour, costs the 10-minute cap.
 */
export function insertionRankScore(addedMinutes: number, onTimeRisk: number, efficiency: number): number {
  return addedMinutes + onTimeRisk * INSERTION_MAX_ADDED_MINUTES + (1 - efficiency) * INSERTION_MAX_ADDED_MINUTES;
}

function pointsFor(route: LiveRoute, extra: RoutingStop[]) {
  return [
    { id: "__depot__", ...route.depot },
    ...[...route.stops, ...extra].map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng })),
  ];
}

function matrixFor(route: LiveRoute, extra: RoutingStop[], given: TravelMatrix | undefined, etaModel: EtaModel | null | undefined, stops: RoutingStop[]): TravelMatrix {
  const points = pointsFor(route, extra);
  const raw = given && points.every((point) => given.ids.includes(point.id)) ? given : fallbackMatrix(points);
  return applyDriveModel(raw, stops, etaModel);
}

function currentOrder(route: LiveRoute, modeled: Map<string, RoutingStop>): RoutingStop[] {
  const seen = new Set<string>();
  const order: RoutingStop[] = [];
  for (const planned of route.plan.sequence) {
    if (planned.kind === "depot_unload") continue;
    const stop = modeled.get(planned.id);
    if (!stop || seen.has(stop.id)) continue;
    seen.add(stop.id);
    order.push(stop);
  }
  const missing = route.stops
    .map((stop) => modeled.get(stop.id))
    .filter((stop): stop is RoutingStop => !!stop && !seen.has(stop.id))
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || byId(a, b));
  return [...order, ...missing];
}

function scoreWalk(walked: ReturnType<typeof evaluateOrder>): number {
  return walked.violations.length * 1e9 + walked.lateStops * 1e6 + walked.meters + walked.driveSec;
}

/** Insert the candidate into the live order. Locked and current stops stay put. */
function insertCandidate(order: RoutingStop[], extra: RoutingStop[], all: RoutingStop[], matrix: TravelMatrix, route: LiveRoute): RoutingStop[] {
  const lockedCount = order.filter((stop) => isLocked(stop.status)).length;
  const remaining = extra.slice().sort((a, b) => tightness(a) - tightness(b) || byId(a, b));
  let next = order.slice();
  const waiting = storeCounts(extra);
  while (remaining.length) {
    let best: { index: number; stopIndex: number; cost: number } | null = null;
    for (let s = 0; s < remaining.length; s++) {
      const stop = remaining[s]!;
      if (dropWaiting(stop, waiting)) continue;
      if (stop.kind === "laundry_return" && stop.orderId) {
        const pickupStillFree = remaining.some((item) => item.kind === "laundry_pickup" && item.orderId === stop.orderId);
        if (pickupStillFree) continue;
      }
      for (let index = lockedCount; index <= next.length; index++) {
        const candidate = next.slice();
        candidate.splice(index, 0, stop);
        if (!precedenceOk(candidate)) continue;
        const walked = evaluateOrder(candidate, all, matrix, route.vehicle, route.vehicle.shiftStartMin);
        const cost = scoreWalk(walked);
        if (
          !best
          || cost < best.cost - 1e-6
          || (Math.abs(cost - best.cost) <= 1e-6 && (index < best.index || (index === best.index && stop.id < remaining[best.stopIndex]!.id)))
        ) {
          best = { index, stopIndex: s, cost };
        }
      }
    }
    if (!best) {
      next.push(remaining.shift()!);
      continue;
    }
    const chosen = remaining.splice(best.stopIndex, 1)[0]!;
    next.splice(best.index, 0, chosen);
    if (chosen.kind === "retail_store_pickup") {
      const key = chosen.retailOrderId ? `retail:${chosen.retailOrderId}` : chosen.shopOrderId ? `shop:${chosen.shopOrderId}` : null;
      if (key) waiting.set(key, Math.max(0, (waiting.get(key) ?? 1) - 1));
    }
  }
  return next;
}

function durationSeconds(walked: ReturnType<typeof evaluateOrder>): number {
  return walked.driveSec + walked.serviceSec + walked.waitSec;
}

/** Rank live routes for a new pickup or store order. Never creates a driver offer. */
export function rankInsertion(request: InsertionRequest): InsertionResult {
  if (!request.enabled) {
    return { enabled: false, offers: [], reason: "routing_insertion is off" };
  }
  const maxAdded = request.maxAddedMinutes ?? INSERTION_MAX_ADDED_MINUTES;
  const offers: RankedOffer[] = [];
  for (const route of request.routes) {
    const modeledStops = applyServiceModel([...route.stops, ...request.candidate.stops], request.etaModel);
    const modeled = new Map(modeledStops.map((stop) => [stop.id, stop]));
    const matrix = matrixFor(route, request.candidate.stops, request.matrices?.[route.driverId], request.etaModel, modeledStops);
    const baselineOrder = currentOrder(route, modeled);
    const baseline = evaluateOrder(baselineOrder, modeledStops.filter((stop) => route.stops.some((item) => item.id === stop.id)), matrix, route.vehicle, route.vehicle.shiftStartMin);
    const extra = request.candidate.stops.map((stop) => modeled.get(stop.id) ?? stop);
    const inserted = insertCandidate(baselineOrder, extra, modeledStops, matrix, route);
    const next = evaluateOrder(inserted, modeledStops, matrix, route.vehicle, route.vehicle.shiftStartMin);
    const addedMinutes = (durationSeconds(next) - durationSeconds(baseline)) / 60;
    const addedMeters = next.meters - baseline.meters;
    const onTimeRisk = risk({ lateStops: next.lateStops, onTimeStops: next.onTimeStops, sequence: next.stops });
    const efficiency = routeEfficiency(addedMeters);
    const over = addedMinutes > maxAdded + 1e-6;
    const feasible = next.violations.length === 0 && !over && next.lateStops <= baseline.lateStops;
    offers.push({
      driverId: route.driverId,
      addedMinutes: Number(addedMinutes.toFixed(2)),
      addedMeters: Number(addedMeters.toFixed(1)),
      onTimeRisk: Number(onTimeRisk.toFixed(3)),
      routeEfficiency: Number(efficiency.toFixed(3)),
      rankScore: Number(insertionRankScore(addedMinutes, onTimeRisk, efficiency).toFixed(3)),
      feasible,
      reason: next.violations.length > 0
        ? next.violations[0] ?? "infeasible"
        : over
          ? `adds ${addedMinutes.toFixed(1)} min, over ${maxAdded}`
          : next.lateStops > baseline.lateStops
            ? "would miss a promised window"
            : "fits",
      sequenceIds: next.stops.map((stop) => stop.id),
    });
  }
  offers.sort((a, b) => {
    if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
    if (a.rankScore !== b.rankScore) return a.rankScore - b.rankScore;
    if (a.addedMinutes !== b.addedMinutes) return a.addedMinutes - b.addedMinutes;
    if (a.onTimeRisk !== b.onTimeRisk) return a.onTimeRisk - b.onTimeRisk;
    if (a.routeEfficiency !== b.routeEfficiency) return b.routeEfficiency - a.routeEfficiency;
    return a.driverId < b.driverId ? -1 : 1;
  });
  return { enabled: true, offers, reason: "ranked" };
}
