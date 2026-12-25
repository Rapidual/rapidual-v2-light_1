import { isDrivingDay } from "./calendar.ts";
import { isLocked, precedenceOk } from "./constraints.ts";
import { fallbackMatrix } from "./geo.ts";
import { applyCustomerStop, startLoad, unloadAtDepot } from "./load.ts";
import { withDueBack } from "./intake.ts";
import { compareFinishedStops, DEPOT_ID, evaluateOrder, lateWindowsFor } from "./optimize.ts";
import type {
  LatLng,
  PlannedStop,
  RoutePlan,
  RoutingStop,
  TravelMatrix,
  Vehicle,
} from "./types.ts";

/** Drive mode holds an ETA when the remaining order is unchanged and the clock moved less than this. */
export const STABLE_ETA_MIN = 2;

export const ORIGIN_ID = "__origin__";

export type ReoptTrigger = "added" | "skipped" | "late" | "completed";

export interface ReoptimizeInput {
  depot: LatLng;
  stops: RoutingStop[];
  vehicle: Vehicle;
  serviceDate: string;
  /** Minutes from midnight, America/Los_Angeles. */
  nowMin: number;
  trigger: ReoptTrigger;
  currentStopId?: string | null;
  origin?: LatLng | null;
  cachedPlan?: RoutePlan | null;
  matrix?: TravelMatrix;
  /** Network dropped, or the caller wants the cached plan recomputed with no Mapbox call. */
  offline?: boolean;
}

export interface ReoptimizeResult {
  plan: RoutePlan;
  trigger: ReoptTrigger;
  keptCurrent: boolean;
  reordered: boolean;
  offline: boolean;
  stableEtas: number;
  previousRemainingIds: string[];
  remainingIds: string[];
}

function byId(a: RoutingStop, b: RoutingStop): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function isDone(status: string | null | undefined): boolean {
  return status === "completed" || status === "done";
}

function isSkipped(status: string | null | undefined): boolean {
  return status === "exception" || status === "skipped";
}

function isCurrentStatus(status: string | null | undefined): boolean {
  return isLocked(status) && !isDone(status);
}

function customerIds(plan: RoutePlan | null | undefined): string[] {
  if (!plan) return [];
  return plan.sequence.filter((stop) => stop.kind !== "depot_unload").map((stop) => stop.id);
}

function openIds(stops: RoutingStop[], done: Set<string>): string[] {
  return stops.filter((stop) => !done.has(stop.id) && !isSkipped(stop.status)).map((stop) => stop.id);
}

function matrixCovers(matrix: TravelMatrix, ids: string[]): boolean {
  return ids.every((id) => matrix.ids.includes(id));
}

function buildMatrix(input: ReoptimizeInput, points: { id: string; lat: number; lng: number }[]): { matrix: TravelMatrix; offline: boolean } {
  const ids = points.map((point) => point.id);
  if (!input.offline && input.matrix && matrixCovers(input.matrix, ids)) {
    return { matrix: input.matrix, offline: false };
  }
  return { matrix: fallbackMatrix(points), offline: true };
}

/** Bags and parcels still on the van after the completed prefix, including any cached WashHQ unload. */
export function loadAfterProgress(
  stops: RoutingStop[],
  cached: RoutePlan | null | undefined,
  done: Set<string>,
): { bags: number; parcels: number } {
  let load = startLoad(stops);
  const byStop = new Map(stops.map((stop) => [stop.id, stop]));
  if (cached) {
    const visited = new Set<string>();
    for (const planned of cached.sequence) {
      if (planned.kind === "depot_unload") {
        const remainingReturns = stops
          .filter((stop) => stop.kind === "laundry_return" && !visited.has(stop.id))
          .reduce((sum, stop) => sum + stop.units, 0);
        load = unloadAtDepot(load, remainingReturns);
        continue;
      }
      if (!done.has(planned.id)) continue;
      const stop = byStop.get(planned.id);
      if (!stop) continue;
      load = applyCustomerStop(load, stop);
      visited.add(stop.id);
    }
    for (const stop of stops.filter((item) => done.has(item.id) && !visited.has(item.id)).sort(compareFinishedStops)) {
      load = applyCustomerStop(load, stop);
    }
    return load;
  }
  for (const stop of stops.filter((item) => done.has(item.id)).sort(compareFinishedStops)) {
    load = applyCustomerStop(load, stop);
  }
  return load;
}

function planFromWalk(
  serviceDate: string,
  depot: LatLng,
  walked: ReturnType<typeof evaluateOrder>,
  matrix: TravelMatrix,
  prefix: PlannedStop[],
  stops: RoutingStop[],
  vehicle: Vehicle,
  startMin: number,
): RoutePlan {
  const sequence = prefix.concat(walked.stops).map((stop, index) => ({
    ...stop,
    seq: index + 1,
    lat: stop.kind === "depot_unload" ? depot.lat : stop.lat,
    lng: stop.kind === "depot_unload" ? depot.lng : stop.lng,
  }));
  const prefixMeters = prefix.reduce((sum, stop) => sum + stop.legMeters, 0);
  const prefixDrive = prefix.reduce((sum, stop) => sum + stop.legSeconds, 0);
  return {
    serviceDate,
    sequence,
    distanceMeters: prefixMeters + walked.meters,
    durationSeconds: walked.driveSec + walked.serviceSec + walked.waitSec,
    driveSeconds: prefixDrive + walked.driveSec,
    serviceSeconds: walked.serviceSec,
    waitSeconds: walked.waitSec,
    lateStops: walked.lateStops,
    onTimeStops: walked.onTimeStops,
    feasible: walked.violations.length === 0,
    violations: walked.violations,
    lateWindows: lateWindowsFor(walked, stops, matrix, vehicle, startMin),
    matrixSource: matrix.source,
    peakBags: walked.peakBags,
    peakParcels: walked.peakParcels,
    dueBackOrder: [],
  };
}

function holdStableEtas(
  plan: RoutePlan,
  cached: RoutePlan | null | undefined,
  remainingIds: string[],
  previousRemainingIds: string[],
): { plan: RoutePlan; stableEtas: number } {
  if (!cached || remainingIds.join("|") !== previousRemainingIds.join("|")) {
    return { plan, stableEtas: 0 };
  }
  const prior = new Map(cached.sequence.map((stop) => [stop.id, stop]));
  let stableEtas = 0;
  const sequence = plan.sequence.map((stop) => {
    const before = prior.get(stop.id);
    if (!before || stop.kind === "depot_unload" || !remainingIds.includes(stop.id)) return stop;
    if (Math.abs(stop.etaMin - before.etaMin) + 1e-6 < STABLE_ETA_MIN) {
      stableEtas += 1;
      return { ...stop, etaMin: before.etaMin, waitMin: before.waitMin, lateMin: before.lateMin };
    }
    return stop;
  });
  return { plan: { ...plan, sequence }, stableEtas };
}

function insertRemaining(
  locked: RoutingStop[],
  free: RoutingStop[],
  all: RoutingStop[],
  matrix: TravelMatrix,
  vehicle: Vehicle,
  nowMin: number,
  start: { prevId: string; load: { bags: number; parcels: number }; visited: Set<string> },
): RoutingStop[] {
  const remaining = free.slice().sort((a, b) => (a.windowEndMin ?? 24 * 60) - (b.windowEndMin ?? 24 * 60) || byId(a, b));
  let order = locked.slice();
  while (remaining.length) {
    let best: { index: number; stopIndex: number; cost: number } | null = null;
    for (let s = 0; s < remaining.length; s++) {
      const stop = remaining[s]!;
      for (let index = locked.length; index <= order.length; index++) {
        const candidate = order.slice();
        candidate.splice(index, 0, stop);
        if (!openPrecedence(candidate, start.visited, all)) continue;
        const walked = evaluateOrder(candidate, all, matrix, vehicle, nowMin, {
          prevId: start.prevId,
          load: start.load,
          visited: start.visited,
          skipDepotCapacityCheck: true,
        });
        const cost = walked.violations.length * 1e9 + walked.lateStops * 1e6 + walked.meters + walked.driveSec;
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
      order.push(remaining.shift()!);
      continue;
    }
    const chosen = remaining.splice(best.stopIndex, 1)[0]!;
    order.splice(best.index, 0, chosen);
  }
  return order;
}

/** Open stops may follow a pickup that is already completed. */
function openPrecedence(open: RoutingStop[], visited: Set<string>, all: RoutingStop[]): boolean {
  const done = all.filter((stop) => visited.has(stop.id));
  return precedenceOk([...done, ...open]);
}

function improveOpen(
  lockedCount: number,
  order: RoutingStop[],
  all: RoutingStop[],
  matrix: TravelMatrix,
  vehicle: Vehicle,
  nowMin: number,
  start: { prevId: string; load: { bags: number; parcels: number }; visited: Set<string> },
): RoutingStop[] {
  const score = (candidate: RoutingStop[]) => {
    const walked = evaluateOrder(candidate, all, matrix, vehicle, nowMin, {
      prevId: start.prevId,
      load: start.load,
      visited: start.visited,
      skipDepotCapacityCheck: true,
    });
    return walked.violations.length * 1e9 + walked.lateStops * 1e6 + walked.meters + walked.driveSec;
  };
  let best = order.slice();
  let bestScore = score(best);
  let improved = true;
  let guard = 0;
  while (improved && guard < 20) {
    improved = false;
    guard += 1;
    for (let i = lockedCount; i < best.length; i++) {
      for (let j = lockedCount; j <= best.length; j++) {
        if (j === i || j === i + 1) continue;
        const next = best.slice();
        const [moved] = next.splice(i, 1);
        next.splice(j > i ? j - 1 : j, 0, moved!);
        if (!openPrecedence(next, start.visited, all)) continue;
        const nextScore = score(next);
        if (nextScore + 1e-6 < bestScore) {
          best = next;
          bestScore = nextScore;
          improved = true;
        }
      }
    }
  }
  return best;
}

function keptOrder(
  cached: RoutePlan | null | undefined,
  open: RoutingStop[],
  current: RoutingStop | null,
): RoutingStop[] | null {
  if (!cached) return null;
  const byStop = new Map(open.map((stop) => [stop.id, stop]));
  const ids = customerIds(cached).filter((id) => byStop.has(id));
  if (ids.length !== open.length) return null;
  const order = ids.map((id) => byStop.get(id)!);
  if (current && order[0]?.id !== current.id) return null;
  return order;
}

/**
 * Reorder the rest of a driver-day after a stop is added, skipped, late, or completed.
 * The current stop stays first among open stops. Works from a cached plan with the fallback matrix.
 */
export function reoptimizeRoute(input: ReoptimizeInput): ReoptimizeResult {
  const trigger = input.trigger;
  if (!isDrivingDay(input.serviceDate)) {
    const empty: RoutePlan = {
      serviceDate: input.serviceDate,
      sequence: [],
      distanceMeters: 0,
      durationSeconds: 0,
      driveSeconds: 0,
      serviceSeconds: 0,
      waitSeconds: 0,
      lateStops: 0,
      onTimeStops: 0,
      feasible: false,
      violations: ["closed date"],
      lateWindows: [],
      matrixSource: "fallback",
      peakBags: 0,
      peakParcels: 0,
      dueBackOrder: [],
    };
    return {
      plan: empty,
      trigger,
      keptCurrent: false,
      reordered: false,
      offline: true,
      stableEtas: 0,
      previousRemainingIds: [],
      remainingIds: [],
    };
  }

  const live = input.stops.filter((stop) => !isSkipped(stop.status));
  const done = new Set(live.filter((stop) => isDone(stop.status)).map((stop) => stop.id));
  const current = live.find((stop) => stop.id === input.currentStopId && !done.has(stop.id))
    ?? live.find((stop) => isCurrentStatus(stop.status) && !done.has(stop.id))
    ?? null;
  const open = live.filter((stop) => !done.has(stop.id));
  const previousRemainingIds = customerIds(input.cachedPlan).filter((id) => open.some((stop) => stop.id === id));

  const origin = input.origin ?? (current ? { lat: current.lat, lng: current.lng } : null);
  const points = [
    { id: DEPOT_ID, lat: input.depot.lat, lng: input.depot.lng },
    ...(origin ? [{ id: ORIGIN_ID, lat: origin.lat, lng: origin.lng }] : []),
    ...live.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng })),
  ];
  const built = buildMatrix(input, points);
  const matrix = built.matrix;
  const load = loadAfterProgress(live, input.cachedPlan, done);
  const visited = new Set(done);
  const prevId = origin ? ORIGIN_ID : DEPOT_ID;
  const start = { prevId, load, visited };

  const locked = current ? [current] : [];
  const free = open.filter((stop) => stop.id !== current?.id);

  let order: RoutingStop[];
  const preserved = trigger === "completed" ? keptOrder(input.cachedPlan, open, current) : null;
  if (preserved && openPrecedence(preserved, visited, live)) {
    const walkedKeep = evaluateOrder(preserved, live, matrix, input.vehicle, input.nowMin, {
      ...start,
      skipDepotCapacityCheck: true,
    });
    const cachedLate = input.cachedPlan?.lateStops ?? walkedKeep.lateStops;
    if (walkedKeep.violations.length === 0 && walkedKeep.lateStops <= cachedLate) order = preserved;
    else order = improveOpen(locked.length, insertRemaining(locked, free, live, matrix, input.vehicle, input.nowMin, start), live, matrix, input.vehicle, input.nowMin, start);
  } else {
    order = improveOpen(
      locked.length,
      insertRemaining(locked, free, live, matrix, input.vehicle, input.nowMin, start),
      live,
      matrix,
      input.vehicle,
      input.nowMin,
      start,
    );
  }

  if (current && order[0]?.id !== current.id) {
    order = [current, ...order.filter((stop) => stop.id !== current.id)];
  }

  const walked = evaluateOrder(order, live, matrix, input.vehicle, input.nowMin, {
    ...start,
    skipDepotCapacityCheck: true,
  });

  const prefix: PlannedStop[] = [];
  const cachedById = new Map(
    (input.cachedPlan?.sequence ?? [])
      .filter((stop) => stop.kind !== "depot_unload")
      .map((stop) => [stop.id, stop]),
  );
  for (const stop of live.filter((item) => done.has(item.id)).sort(compareFinishedStops)) {
    const cached = cachedById.get(stop.id);
    prefix.push(cached ?? {
      id: stop.id,
      kind: stop.kind,
      seq: prefix.length + 1,
      lat: stop.lat,
      lng: stop.lng,
      etaMin: input.nowMin,
      waitMin: 0,
      lateMin: 0,
      legMeters: 0,
      legSeconds: 0,
      loadBags: 0,
      loadParcels: 0,
    });
  }

  let plan = planFromWalk(input.serviceDate, input.depot, walked, matrix, prefix, input.stops, input.vehicle, input.vehicle.shiftStartMin);
  const remainingIds = order.map((stop) => stop.id);
  const held = holdStableEtas(plan, input.cachedPlan, remainingIds, previousRemainingIds.length ? previousRemainingIds : remainingIds);
  plan = withDueBack(held.plan, input.stops);

  const openSequence = plan.sequence.filter((stop) => stop.kind !== "depot_unload" && !done.has(stop.id)).map((stop) => stop.id);
  const keptCurrent = !current || openSequence[0] === current.id;
  const reordered = previousRemainingIds.join("|") !== remainingIds.join("|");

  return {
    plan,
    trigger,
    keptCurrent,
    reordered,
    offline: built.offline || input.offline === true,
    stableEtas: held.stableEtas,
    previousRemainingIds,
    remainingIds,
  };
}
