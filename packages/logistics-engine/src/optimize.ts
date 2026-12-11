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
import {
  ASSUMED_SERVICE_MINUTES_PER_STOP,
  ASSUMED_TRAVEL_SPEED_MPH,
  assessSchedule,
  assumedDepartureMinute,
  hasTimeWindow,
  isLockedStop,
  parseClock,
} from "./schedule";
import { isInsideServiceArea, OC_SERVICE_AREA_BBOX, type ServiceAreaBBox } from "./serviceArea";
import type { DepotEnds, ExcludedStop, LatLng, OptimizeInput, OptimizedRoute, RouteViolation, SequenceStop } from "./types";

export { isInsideServiceArea, OC_SERVICE_AREA_BBOX };
export type { ServiceAreaBBox } from "./serviceArea";

export {
  ASSUMED_SERVICE_MINUTES_PER_STOP,
  ASSUMED_TRAVEL_SPEED_MPH,
} from "./schedule";

export type {
  CapacityConfig,
  DepotEnds,
  LatLng,
  LegLoad,
  OptimizeInput,
  OptimizedRoute,
  RouteCheck,
  ExcludedStop,
  RouteViolation,
  RouteViolationCode,
  SequenceStop,
  ValidateRouteOptions,
  ViolationSeverity,
} from "./types";

export { isRoutableCoordinate, validateRoute } from "./invariants";

type PlacedStop = SequenceStop & LatLng;

const dist = (a: LatLng, b: LatLng) => milesBetween(a, b);

function isPlaced(stop: SequenceStop): stop is PlacedStop {
  return isRoutableCoordinate(stop.lat, stop.lng, stop.coordSource);
}

/** Closed tour when a depot is known. `from` is the leg start when it is not the depot. */
function tourDistance(ends: DepotEnds | null, order: PlacedStop[], from?: LatLng | null): number {
  if (order.length === 0) return 0;
  const begin = from ?? ends?.start ?? null;
  let total = begin ? dist(begin, order[0]!) : 0;
  for (let i = 0; i < order.length - 1; i++) total += dist(order[i]!, order[i + 1]!);
  if (ends) total += dist(order[order.length - 1]!, ends.end);
  return total;
}

interface Timing {
  departAt: number;
  service: number;
  speed: number;
  useWindows: boolean;
  start: LatLng | null;
}

/**
 * Nearest neighbour. A retail drop-off waits until every routable store pickup
 * for that order is placed. With no depot, the first stop is the eligible one
 * with the lowest id. Distance ties break by stop id.
 */
function betterTimed(distance: number, id: string, lateness: number, bestD: number, bestId: string, bestLateness: number): boolean {
  if (lateness < bestLateness) return true;
  if (lateness > bestLateness) return false;
  return prefersStop(distance, id, bestD, bestId);
}

function nearestNeighbor(start: LatLng | null, stops: PlacedStop[], timing: Timing | null): PlacedStop[] {
  const remaining = stops.slice();
  const waiting = pickupCountByOrder(stops);
  const order: PlacedStop[] = [];
  let cur: LatLng | null = start;
  let clock = timing?.departAt ?? 0;
  const useWindows = timing?.useWindows === true;
  while (remaining.length) {
    let bestI = -1;
    let bestD = Infinity;
    let bestId = "";
    let bestLateness = Infinity;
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
      const lateness = useWindows ? assessSchedule([stop], cur, clock, timing!.service, timing!.speed).totalLateness : 0;
      const better = useWindows
        ? bestI < 0 || betterTimed(d, stop.id, lateness, bestD, bestId, bestLateness)
        : bestI < 0 || prefersStop(d, stop.id, bestD, bestId);
      if (better) {
        bestI = i;
        bestD = d;
        bestId = stop.id;
        bestLateness = lateness;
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
    if (useWindows && timing) {
      clock = assessSchedule([next], cur, clock, timing.service, timing.speed).finishMinute;
    }
    cur = next;
  }
  return order;
}

/**
 * 2-opt on the free routable stops. Reversals that break precedence are rejected.
 * With windows, a feasible tour beats a shorter late one.
 * Each pass is O(n^2) candidates and each candidate rechecks the clock in O(n),
 * so a day with 10x stops (about 100) stays within the 60-pass guard.
 */
function twoOpt(ends: DepotEnds | null, initial: PlacedStop[], timing: Timing | null, from: LatLng | null): PlacedStop[] {
  const required = pickupCountByOrder(initial);
  const scoreOf = (order: PlacedStop[]) => ({
    lateness: timing?.useWindows ? assessSchedule(order, from, timing.departAt, timing.service, timing.speed).totalLateness : 0,
    dist: tourDistance(ends, order, from),
  });
  let best = initial.slice();
  let bestScore = scoreOf(best);
  let improved = true;
  let guard = 0;
  while (improved && guard < 60) {
    improved = false;
    guard++;
    for (let i = 0; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const candidate = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
        if (!respectsPrecedence(candidate, required)) continue;
        const score = scoreOf(candidate);
        const betterLateness = score.lateness < bestScore.lateness;
        const tighter = score.lateness === bestScore.lateness && score.dist + 1e-9 < bestScore.dist;
        if (betterLateness || tighter) {
          best = candidate;
          bestScore = score;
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

function legacySeat(seated: SequenceStop[], stop: SequenceStop): number {
  if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
    const dropAt = seated.findIndex((item) => item.kind === "retail_dropoff" && item.retailOrderId === stop.retailOrderId);
    if (dropAt >= 0) return dropAt;
  }
  if (stop.kind === "retail_dropoff" && stop.retailOrderId) {
    let after = 0;
    seated.forEach((item, index) => {
      if (item.kind === "retail_store_pickup" && item.retailOrderId === stop.retailOrderId) after = index + 1;
    });
    return Math.max(after, 0);
  }
  return seated.length;
}

function seatLegal(seated: SequenceStop[], stop: SequenceStop, index: number): boolean {
  if (stop.kind === "retail_dropoff" && stop.retailOrderId) {
    const pickupAt = seated.findIndex((item) => item.kind === "retail_store_pickup" && item.retailOrderId === stop.retailOrderId);
    if (pickupAt >= 0 && index <= pickupAt) return false;
  }
  if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
    const dropAt = seated.findIndex((item) => item.kind === "retail_dropoff" && item.retailOrderId === stop.retailOrderId);
    if (dropAt >= 0 && index > dropAt) return false;
  }
  return true;
}

/** Move unroutable stops only when that is the only way to honor a window. */
function seatUnroutable(order: SequenceStop[], timing: Timing, holdIds?: ReadonlySet<string>): SequenceStop[] {
  if (!timing.useWindows) return order;
  const placed = order.filter(isPlaced);
  const loose = order.filter((stop) => !isPlaced(stop)).sort(byId);
  let seated: SequenceStop[] = placed.slice();
  for (const stop of loose) {
    const legacy = legacySeat(seated, stop);
    let bestLate = Infinity;
    const ties: number[] = [];
    for (let index = 0; index <= seated.length; index++) {
      if (!seatLegal(seated, stop, index)) continue;
      const next = seated.slice();
      next.splice(index, 0, stop);
      const late = assessSchedule(next, timing.start, timing.departAt, timing.service, timing.speed, holdIds).totalLateness;
      if (late < bestLate) {
        bestLate = late;
        ties.length = 0;
        ties.push(index);
      } else if (late === bestLate) ties.push(index);
    }
    const chosen = ties.includes(legacy) ? legacy : (ties[0] ?? seated.length);
    seated.splice(chosen, 0, stop);
  }
  return seated;
}

function outsideArea(point: LatLng, area: ServiceAreaBBox): boolean {
  return !isInsideServiceArea(point.lat, point.lng, area);
}

function activeArea(input: OptimizeInput): ServiceAreaBBox {
  return input.serviceArea ?? OC_SERVICE_AREA_BBOX;
}

function isRetailLeg(stop: SequenceStop): boolean {
  return !!stop.retailOrderId && (stop.kind === "retail_store_pickup" || stop.kind === "retail_dropoff");
}

function legOutside(stop: SequenceStop, area: ServiceAreaBBox): boolean {
  return isPlaced(stop) && outsideArea(stop, area);
}

interface AreaGate {
  /** Stops that stay on the sequence, locked ones included. */
  stops: SequenceStop[];
  /** Free stops left out. Locked stops are never here. */
  excludedStops: SequenceStop[];
  /** Free outside stops kept on the list so a retail order is not split. They are not route points. */
  holdIds: ReadonlySet<string>;
  ends: DepotEnds | null;
  origin: LatLng | null;
  violations: RouteViolation[];
  /** Undefined when no depot was supplied, or an outside depot was dropped. Invalid depots pass through. */
  depotForCheck: OptimizeInput["depot"];
  area: ServiceAreaBBox;
}

/**
 * Laundry outside the area is excluded per stop. A retail order with any
 * outside leg is excluded as a whole, one warning listing every leg id,
 * unless a leg is already done or active: those stay, and the other legs
 * stay with them so a drop-off is not left without its pickup. Locked
 * stops are never excluded. A supplied depot that cannot be used is
 * dropped and reported as a depot violation.
 */
function applyServiceArea(input: OptimizeInput): AreaGate {
  const area = activeArea(input);
  const violations: RouteViolation[] = [];
  const orders = new Map<string, SequenceStop[]>();
  for (const stop of input.stops) {
    if (!isRetailLeg(stop)) continue;
    const id = stop.retailOrderId!;
    const legs = orders.get(id);
    if (legs) legs.push(stop);
    else orders.set(id, [stop]);
  }
  const tainted = new Set<string>();
  const anchored = new Set<string>();
  for (const [id, legs] of orders) {
    if (legs.some((leg) => legOutside(leg, area))) tainted.add(id);
    if (legs.some((leg) => isLockedStop(leg.status))) anchored.add(id);
  }

  const excludedStops: SequenceStop[] = [];
  const stops: SequenceStop[] = [];
  const holdIds = new Set<string>();
  for (const stop of input.stops) {
    const orderId = isRetailLeg(stop) ? stop.retailOrderId! : null;
    const orderTainted = orderId != null && tainted.has(orderId);
    if (isLockedStop(stop.status)) {
      stops.push(stop);
      continue;
    }
    if (orderTainted && !anchored.has(orderId!)) {
      excludedStops.push(stop);
      continue;
    }
    if (!orderTainted && !isRetailLeg(stop) && legOutside(stop, area)) {
      excludedStops.push(stop);
      continue;
    }
    if (legOutside(stop, area)) holdIds.add(stop.id);
    stops.push(stop);
  }

  for (const [id, legs] of orders) {
    if (!tainted.has(id)) continue;
    violations.push({
      code: "outside_service_area",
      severity: "warning",
      retailOrderId: id,
      stopIds: legs.map((leg) => leg.id),
      message: `Retail order ${id} is outside the service area (${legs.map((leg) => leg.id).join(", ")})`,
    });
  }
  for (const stop of input.stops) {
    if (isRetailLeg(stop) || !legOutside(stop, area)) continue;
    violations.push({
      code: "outside_service_area",
      severity: "warning",
      stopId: stop.id,
      lat: stop.lat as number,
      lng: stop.lng as number,
      message: `Stop ${stop.id} is outside the service area`,
    });
  }

  const resolved = input.depot == null ? null : resolveDepot(input.depot);
  let ends = resolved;
  let depotForCheck: OptimizeInput["depot"] = input.depot == null ? undefined : input.depot;
  if (resolved && (outsideArea(resolved.start, area) || outsideArea(resolved.end, area))) {
    const point = outsideArea(resolved.start, area) ? resolved.start : resolved.end;
    violations.push({
      code: "depot",
      lat: point.lat,
      lng: point.lng,
      message: "Depot is outside the service area",
    });
    ends = null;
    depotForCheck = undefined;
  }

  const originCandidate = input.origin && isRoutableCoordinate(input.origin.lat, input.origin.lng) ? input.origin : null;
  const origin = originCandidate && !outsideArea(originCandidate, area) ? originCandidate : null;
  if (originCandidate && !origin) {
    violations.push({
      code: "outside_service_area",
      severity: "warning",
      lat: originCandidate.lat,
      lng: originCandidate.lng,
      message: "Start is outside the service area",
    });
  }

  return { stops, excludedStops, holdIds, ends, origin, violations, depotForCheck, area };
}

export function optimizeManifest(input: OptimizeInput): OptimizedRoute {
  const capacity = resolveCapacity(input);
  const unitsCap = capacity.units ?? null;
  const speed = input.avgSpeedMph ?? ASSUMED_TRAVEL_SPEED_MPH;
  const service = input.serviceMinutesPerStop ?? ASSUMED_SERVICE_MINUTES_PER_STOP;
  const gated = applyServiceArea(input);
  const ends = gated.ends;
  const locked = gated.stops.filter((stop) => isLockedStop(stop.status));
  const free = gated.stops.filter((stop) => !isLockedStop(stop.status));
  const origin = gated.origin;
  let lastLocked: PlacedStop | null = null;
  for (const stop of [...locked].reverse()) {
    if (!isPlaced(stop) || gated.holdIds.has(stop.id) || legOutside(stop, gated.area)) continue;
    lastLocked = stop;
    break;
  }
  const start = origin ?? (lastLocked ? { lat: lastLocked.lat, lng: lastLocked.lng } : (ends?.start ?? null));
  const departAt = assumedDepartureMinute(free, input.departAtMinutes);
  const timing: Timing = {
    departAt,
    service,
    speed,
    useWindows: free.some(hasTimeWindow),
    start,
  };

  const placed = free.filter(isPlaced).filter((stop) => !gated.holdIds.has(stop.id));
  const unroutable = free.filter((stop) => !isPlaced(stop) || gated.holdIds.has(stop.id));
  const placedOrder = twoOpt(ends, nearestNeighbor(start, placed, timing), timing, start);
  const mixed = displayOrder(placedOrder, unroutable, free);
  const freeSequence = seatUnroutable(mixed, timing, gated.holdIds);
  const sequence = [...locked, ...freeSequence];
  const miles = tourDistance(ends, placedOrder, start);
  const windowPlan = assessSchedule(freeSequence, start, departAt, service, speed, gated.holdIds);
  const walked = walkLoad(sequence, capacity);
  const check = validateRoute(sequence, gated.stops, {
    depot: gated.depotForCheck == null ? undefined : gated.depotForCheck,
    capacity,
  });
  const excludedWindows: RouteViolation[] = [];
  for (const stop of gated.excludedStops) {
    const close = parseClock(stop.windowEnd);
    if (close == null || close < departAt || close > windowPlan.finishMinute) continue;
    excludedWindows.push({
      code: "window",
      severity: "warning",
      stopId: stop.id,
      message: `Stop ${stop.id} window closes during the route`,
    });
  }
  const violations = [...check.violations, ...windowPlan.violations, ...gated.violations, ...excludedWindows];
  const depotUnmeasured = input.depot != null && ends == null;
  const excluded: ExcludedStop[] = gated.excludedStops.map((stop) => ({
    id: stop.id,
    reason: "outside_service_area",
    windowStart: stop.windowStart ?? null,
    windowEnd: stop.windowEnd ?? null,
    serviceMinutes: service,
    eta: null,
  }));

  return {
    sequence,
    depot: ends,
    distanceMiles: depotUnmeasured ? null : Number(miles.toFixed(2)),
    durationMinutes: depotUnmeasured ? null : Math.round((miles / speed) * 60 + service * placedOrder.length + windowPlan.waitMinutes),
    initialLoad: walked.initialLoad,
    peakLoad: walked.peakLoad,
    capacity: unitsCap,
    capacityBags: capacity.bags ?? null,
    capacityParcels: capacity.parcels ?? null,
    fill: fillRatio(walked.peakLoad, unitsCap),
    utilization: Number(Math.min(0.99, walked.peakLoad ? walked.averageLoad / walked.peakLoad : 0).toFixed(3)),
    loadedLegRatio: Number((walked.totalLegs ? walked.loadedLegs / walked.totalLegs : 0).toFixed(3)),
    feasible: !violations.some((violation) => violation.severity !== "warning"),
    violations,
    laundryLegs: sequence.filter((s) => !isRetailKind(s.kind)).length,
    parcelLegs: sequence.filter((s) => isRetailKind(s.kind)).length,
    loadProfile: walked.profile,
    ...(excluded.length ? { excluded } : {}),
    ...(depotUnmeasured ? { depotLegsUnmeasured: true as const } : {}),
  };
}
