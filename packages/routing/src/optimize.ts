import {
  DEFAULT_SERVICE_MINUTES,
} from "./constants.ts";
import { dropWaiting, isLocked, precedenceOk, storeCounts, storeOrderKey } from "./constraints.ts";
import { applyDriveModel, applyServiceModel } from "./eta.ts";
import { fallbackMatrix, leg } from "./geo.ts";
import { withDueBack } from "./intake.ts";
import { applyCustomerStop, remainingReturnBags, startLoad, unloadAtDepot } from "./load.ts";
import {
  applyPhysicalStop,
  physicalLimitsOn,
  remainingReturnStops,
  startPhysicalLoad,
  stopVolumeLiters,
  stopWeightKg,
  unloadPhysicalAtDepot,
  type PhysicalLoad,
} from "./physical.ts";
import type {
  OptimizeInput,
  PlannedStop,
  LateWindow,
  RoutePlan,
  RoutingStop,
  TravelMatrix,
  Vehicle,
} from "./types.ts";

const DEPOT_ID = "__depot__";

function byId(a: RoutingStop, b: RoutingStop): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function isDoneStatus(status: string | null | undefined): boolean {
  return status === "completed" || status === "done";
}

/** Finished stops sort by completed_at. A missing time is not invented; seq then id break the tie. */
export function compareFinishedStops(a: RoutingStop, b: RoutingStop): number {
  const aDone = isDoneStatus(a.status);
  const bDone = isDoneStatus(b.status);
  if (aDone && bDone) {
    if (a.completedAt && b.completedAt && a.completedAt !== b.completedAt) {
      return a.completedAt < b.completedAt ? -1 : 1;
    }
    if (a.completedAt && !b.completedAt) return -1;
    if (!a.completedAt && b.completedAt) return 1;
  }
  return (a.seq ?? 0) - (b.seq ?? 0) || byId(a, b);
}

function serviceMin(stop: RoutingStop): number {
  return stop.serviceMinutes ?? DEFAULT_SERVICE_MINUTES;
}

function tightness(stop: RoutingStop): number {
  return stop.windowEndMin ?? 24 * 60;
}

function matrixFor(input: OptimizeInput): TravelMatrix {
  if (input.matrix) return input.matrix;
  return fallbackMatrix([
    { id: DEPOT_ID, ...input.depot },
    ...input.stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng })),
  ]);
}

interface Walk {
  stops: PlannedStop[];
  meters: number;
  driveSec: number;
  serviceSec: number;
  waitSec: number;
  lateStops: number;
  onTimeStops: number;
  peakBags: number;
  peakParcels: number;
  finishMin: number;
  violations: string[];
}

export interface WalkStart {
  prevId: string;
  load: { bags: number; parcels: number };
  visited: Iterable<string>;
  seq?: number;
  /** Mid-route: returns already left the depot, so the morning depot check is skipped. */
  skipDepotCapacityCheck?: boolean;
}

function walk(
  order: RoutingStop[],
  all: RoutingStop[],
  matrix: TravelMatrix,
  vehicle: Vehicle,
  startMin: number,
  start?: WalkStart,
): Walk {
  const planned: PlannedStop[] = [];
  const violations: string[] = [];
  let load = start ? { bags: start.load.bags, parcels: start.load.parcels } : startLoad(all);
  const physicalOn = physicalLimitsOn(vehicle);
  let physical: PhysicalLoad = startPhysicalLoad(all);
  if (start) {
    physical = { ...physical, bags: load.bags, parcels: load.parcels };
  }
  let peakBags = load.bags;
  let peakParcels = load.parcels;
  const pickedAt = new Map<string, number>();
  const ceilingOf = (stop: RoutingStop): number | null => {
    if (stop.maxInCarMin != null && Number.isFinite(stop.maxInCarMin)) return stop.maxInCarMin;
    return null;
  };
  const ceilingKey = (stop: RoutingStop): string => storeOrderKey(stop) ?? stop.orderId ?? stop.id;
  if (!start?.skipDepotCapacityCheck && load.bags > vehicle.bags) {
    violations.push("returns exceed bag capacity at the depot");
  }
  if (physicalOn && !start?.skipDepotCapacityCheck) {
    if (vehicle.volumeLiters != null && physical.volumeLiters > vehicle.volumeLiters) {
      violations.push("returns exceed volume capacity at the depot");
    }
    if (vehicle.weightKg != null && physical.weightKg > vehicle.weightKg) {
      violations.push("returns exceed weight capacity at the depot");
    }
  }
  if (start && load.bags > vehicle.bags) violations.push("bag capacity at reoptimization");
  if (start && load.parcels > vehicle.parcels) violations.push("parcel capacity at reoptimization");
  const visited = new Set<string>(start ? start.visited : []);
  let prev = start?.prevId ?? DEPOT_ID;
  let timeMin = startMin;
  let meters = 0;
  let driveSec = 0;
  let serviceSec = 0;
  let waitSec = 0;
  let lateStops = 0;
  let onTimeStops = 0;
  let seq = start?.seq ?? 1;

  const visitDepotIfNeeded = (next: RoutingStop | null) => {
    const nextPickup = next?.kind === "laundry_pickup" ? next.units : 0;
    const nextVolume = physicalOn && next && (next.kind === "laundry_pickup" || next.kind === "retail_store_pickup")
      ? stopVolumeLiters(next)
      : 0;
    const nextWeight = physicalOn && next && (next.kind === "laundry_pickup" || next.kind === "retail_store_pickup")
      ? stopWeightKg(next)
      : 0;
    const bagsOk = load.bags + nextPickup <= vehicle.bags;
    const volumeOk = !physicalOn || vehicle.volumeLiters == null || physical.volumeLiters + nextVolume <= vehicle.volumeLiters + 1e-6;
    const weightOk = !physicalOn || vehicle.weightKg == null || physical.weightKg + nextWeight <= vehicle.weightKg + 1e-6;
    if (bagsOk && volumeOk && weightOk) return;
    const travel = leg(matrix, prev, DEPOT_ID);
    meters += travel.meters;
    driveSec += travel.seconds;
    timeMin += travel.seconds / 60;
    load = unloadAtDepot(load, remainingReturnBags(all, visited));
    if (physicalOn) physical = unloadPhysicalAtDepot(physical, remainingReturnStops(all, visited));
    planned.push({
      id: `depot-unload-${seq}`,
      kind: "depot_unload",
      seq: seq++,
      lat: matrix.ids.includes(DEPOT_ID) ? 0 : 0,
      lng: 0,
      etaMin: timeMin,
      waitMin: 0,
      lateMin: 0,
      legMeters: travel.meters,
      legSeconds: travel.seconds,
      loadBags: load.bags,
      loadParcels: load.parcels,
    });
    prev = DEPOT_ID;
  };

  for (const stop of order) {
    visitDepotIfNeeded(stop);
    const travel = leg(matrix, prev, stop.id);
    meters += travel.meters;
    driveSec += travel.seconds;
    const arrival = timeMin + travel.seconds / 60;
    const open = stop.windowStartMin ?? null;
    const close = stop.windowEndMin ?? null;
    const wait = open != null && arrival < open ? open - arrival : 0;
    const serviceStart = arrival + wait;
    const late = close != null && serviceStart > close ? serviceStart - close : 0;
    if (late > 0) lateStops += 1;
    else onTimeStops += 1;
    waitSec += wait * 60;
    const svc = serviceMin(stop);
    serviceSec += svc * 60;
    load = applyCustomerStop(load, stop);
    if (physicalOn) physical = applyPhysicalStop({ ...physical, bags: load.bags, parcels: load.parcels }, stop);
    if (load.bags < -1e-9) violations.push(`negative bags after ${stop.id}`);
    if (load.parcels < -1e-9) violations.push(`negative parcels after ${stop.id}`);
    if (load.bags > vehicle.bags) violations.push(`bag capacity after ${stop.id}`);
    if (load.parcels > vehicle.parcels) violations.push(`parcel capacity after ${stop.id}`);
    if (physicalOn && vehicle.volumeLiters != null && physical.volumeLiters > vehicle.volumeLiters + 1e-6) {
      violations.push(`volume capacity after ${stop.id}`);
    }
    if (physicalOn && vehicle.weightKg != null && physical.weightKg > vehicle.weightKg + 1e-6) {
      violations.push(`weight capacity after ${stop.id}`);
    }
    peakBags = Math.max(peakBags, load.bags);
    peakParcels = Math.max(peakParcels, load.parcels);
    timeMin = serviceStart + svc;
    if (stop.kind === "retail_store_pickup" || stop.kind === "laundry_pickup") {
      pickedAt.set(ceilingKey(stop), timeMin);
    }
    if (stop.kind === "retail_dropoff" || stop.kind === "laundry_return") {
      const ceiling = ceilingOf(stop);
      const started = pickedAt.get(ceilingKey(stop));
      if (ceiling != null && started != null && serviceStart - started - 1e-6 > ceiling) {
        violations.push(`time in car after ${stop.id}`);
      }
    }
    visited.add(stop.id);
    planned.push({
      id: stop.id,
      kind: stop.kind,
      seq: seq++,
      lat: stop.lat,
      lng: stop.lng,
      etaMin: arrival,
      waitMin: wait,
      lateMin: late,
      legMeters: travel.meters,
      legSeconds: travel.seconds,
      loadBags: load.bags,
      loadParcels: load.parcels,
    });
    prev = stop.id;
  }

  const home = leg(matrix, prev, DEPOT_ID);
  meters += home.meters;
  driveSec += home.seconds;
  timeMin += home.seconds / 60;
  load = unloadAtDepot(load, remainingReturnBags(all, visited));
  if (physicalOn) physical = unloadPhysicalAtDepot(physical, remainingReturnStops(all, visited));
  // The return leg is already in meters and drive time. The sequence needs the WashHQ arrival.
  if (order.length > 0 || planned.length > 0 || (start != null && visited.size > 0)) {
    planned.push({
      id: "depot-return",
      kind: "depot_unload",
      seq: seq++,
      lat: 0,
      lng: 0,
      etaMin: timeMin,
      waitMin: 0,
      lateMin: 0,
      legMeters: home.meters,
      legSeconds: home.seconds,
      loadBags: load.bags,
      loadParcels: load.parcels,
    });
  }
  if (timeMin > vehicle.shiftEndMin + 1e-6) violations.push("shift end");
  if (!precedenceOk(order)) violations.push("precedence");

  return {
    stops: planned,
    meters,
    driveSec,
    serviceSec,
    waitSec,
    lateStops,
    onTimeStops,
    peakBags,
    peakParcels,
    finishMin: timeMin,
    violations,
  };
}

function score(walked: Walk): number {
  return walked.violations.length * 1e9 + walked.lateStops * 1e6 + walked.meters + walked.driveSec;
}

function cheapestInsertion(
  locked: RoutingStop[],
  free: RoutingStop[],
  all: RoutingStop[],
  matrix: TravelMatrix,
  vehicle: Vehicle,
  startMin: number,
): RoutingStop[] {
  const remaining = free.slice().sort((a, b) => tightness(a) - tightness(b) || byId(a, b));
  let order = locked.slice();
  const waiting = storeCounts(free);
  while (remaining.length) {
    let best: { index: number; stopIndex: number; cost: number } | null = null;
    for (let s = 0; s < remaining.length; s++) {
      const stop = remaining[s]!;
      if (dropWaiting(stop, waiting)) continue;
      if (stop.kind === "laundry_return" && stop.orderId) {
        const pickupStillFree = remaining.some((item) => item.kind === "laundry_pickup" && item.orderId === stop.orderId);
        if (pickupStillFree) continue;
      }
      for (let index = locked.length; index <= order.length; index++) {
        const candidate = order.slice();
        candidate.splice(index, 0, stop);
        if (!precedenceOk(candidate.filter((item) => !isLocked(item.status) || locked.includes(item)))) {
          if (!precedenceOk(candidate)) continue;
        }
        if (!precedenceOk(candidate)) continue;
        const walked = walk(candidate, all, matrix, vehicle, startMin);
        const cost = score(walked);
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
      const stop = remaining.shift()!;
      order.push(stop);
      continue;
    }
    const chosen = remaining.splice(best.stopIndex, 1)[0]!;
    order.splice(best.index, 0, chosen);
    const storeKey = storeOrderKey(chosen);
    if (chosen.kind === "retail_store_pickup" && storeKey) {
      const left = (waiting.get(storeKey) ?? 1) - 1;
      if (left <= 0) waiting.delete(storeKey);
      else waiting.set(storeKey, left);
    }
  }
  return order;
}

function improve(
  lockedCount: number,
  order: RoutingStop[],
  all: RoutingStop[],
  matrix: TravelMatrix,
  vehicle: Vehicle,
  startMin: number,
): RoutingStop[] {
  let best = order.slice();
  let bestScore = score(walk(best, all, matrix, vehicle, startMin));
  let improved = true;
  let guard = 0;
  while (improved && guard < 40) {
    improved = false;
    guard += 1;
    for (let i = lockedCount; i < best.length; i++) {
      for (let j = lockedCount; j <= best.length; j++) {
        if (j === i || j === i + 1) continue;
        const next = best.slice();
        const [moved] = next.splice(i, 1);
        const insertAt = j > i ? j - 1 : j;
        next.splice(insertAt, 0, moved!);
        if (!precedenceOk(next)) continue;
        const nextScore = score(walk(next, all, matrix, vehicle, startMin));
        if (nextScore + 1e-6 < bestScore) {
          best = next;
          bestScore = nextScore;
          improved = true;
        }
      }
    }
    for (let i = lockedCount; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const next = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
        if (!precedenceOk(next)) continue;
        const nextScore = score(walk(next, all, matrix, vehicle, startMin));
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

/**
 * When a plan still misses a window, keep searching moves that cut late stops.
 * A move that leaves the late count unchanged is kept only when total late minutes fall,
 * so a later reverse can clear the remaining miss. Miles stay the tie-break.
 */
function reduceLateness(
  lockedCount: number,
  order: RoutingStop[],
  all: RoutingStop[],
  matrix: TravelMatrix,
  vehicle: Vehicle,
  startMin: number,
): RoutingStop[] {
  const rank = (candidate: RoutingStop[]) => {
    const walked = walk(candidate, all, matrix, vehicle, startMin);
    const lateMin = walked.stops.reduce((sum, stop) => sum + stop.lateMin, 0);
    return { lateStops: walked.lateStops, lateMin, meters: walked.meters, score: score(walked) };
  };
  let best = order.slice();
  let bestRank = rank(best);
  if (bestRank.lateStops === 0) return best;
  let guard = 0;
  let improved = true;
  while (improved && guard < 40 && bestRank.lateStops > 0) {
    improved = false;
    guard += 1;
    const consider = (next: RoutingStop[]) => {
      if (!precedenceOk(next)) return false;
      const nextRank = rank(next);
      const better = nextRank.lateStops < bestRank.lateStops
        || (nextRank.lateStops === bestRank.lateStops && nextRank.lateMin + 1e-6 < bestRank.lateMin && nextRank.meters <= bestRank.meters * 1.02)
        || (nextRank.lateStops === bestRank.lateStops && Math.abs(nextRank.lateMin - bestRank.lateMin) <= 1e-6 && nextRank.score + 1e-6 < bestRank.score);
      if (!better) return false;
      best = next;
      bestRank = nextRank;
      improved = true;
      return true;
    };
    for (let i = lockedCount; i < best.length && bestRank.lateStops > 0; i++) {
      for (let j = lockedCount; j <= best.length; j++) {
        if (j === i || j === i + 1) continue;
        const next = best.slice();
        const [moved] = next.splice(i, 1);
        next.splice(j > i ? j - 1 : j, 0, moved!);
        if (consider(next)) break;
      }
    }
    for (let i = lockedCount; i < best.length - 1 && bestRank.lateStops > 0; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const next = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
        if (consider(next)) break;
      }
    }
  }
  return best;
}

function lateMinutes(walked: Walk): number {
  return walked.stops.reduce((sum, stop) => sum + stop.lateMin, 0);
}

function betterLate(next: Walk, best: Walk): boolean {
  if (next.violations.length !== best.violations.length) return next.violations.length < best.violations.length;
  if (next.lateStops !== best.lateStops) return next.lateStops < best.lateStops;
  const nextLate = lateMinutes(next);
  const bestLate = lateMinutes(best);
  if (nextLate + 1e-6 < bestLate) return true;
  if (Math.abs(nextLate - bestLate) <= 1e-6 && next.meters + 1e-6 < best.meters) return true;
  return false;
}

/** Relocate and reverse until late stops stop falling. Miles may rise when a window can still be met. */
function clearLateness(
  order: RoutingStop[],
  all: RoutingStop[],
  matrix: TravelMatrix,
  vehicle: Vehicle,
  startMin: number,
): RoutingStop[] {
  let best = order.slice();
  let bestWalk = walk(best, all, matrix, vehicle, startMin);
  let guard = 0;
  let improved = true;
  while (improved && guard < 40 && bestWalk.lateStops > 0) {
    improved = false;
    guard += 1;
    const consider = (next: RoutingStop[]) => {
      if (!precedenceOk(next)) return false;
      const nextWalk = walk(next, all, matrix, vehicle, startMin);
      if (!betterLate(nextWalk, bestWalk)) return false;
      best = next;
      bestWalk = nextWalk;
      improved = true;
      return true;
    };
    for (let i = 0; i < best.length && bestWalk.lateStops > 0; i++) {
      for (let j = 0; j <= best.length; j++) {
        if (j === i || j === i + 1) continue;
        const next = best.slice();
        const [moved] = next.splice(i, 1);
        next.splice(j > i ? j - 1 : j, 0, moved!);
        if (consider(next)) break;
      }
    }
    for (let i = 0; i < best.length - 1 && bestWalk.lateStops > 0; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const next = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
        if (consider(next)) break;
      }
    }
  }
  return best;
}

/**
 * A late laundry return can be feasible and still sit after noon because a single
 * relocate creates other misses. Rebuild with returns first, then clear lateness.
 */
function repairLateReturns(
  locked: RoutingStop[],
  order: RoutingStop[],
  all: RoutingStop[],
  matrix: TravelMatrix,
  vehicle: Vehicle,
  startMin: number,
): RoutingStop[] {
  const current = walk(order, all, matrix, vehicle, startMin);
  if (current.lateStops === 0 || locked.length > 0) return order;
  const lateReturn = current.stops.some((planned) => {
    if (planned.lateMin <= 0) return false;
    return all.some((stop) => stop.id === planned.id && stop.kind === "laundry_return");
  });
  if (!lateReturn) return order;
  const returns = all.filter((stop) => stop.kind === "laundry_return");
  const rest = all.filter((stop) => stop.kind !== "laundry_return");
  const morning = cheapestInsertion([], returns, all, matrix, vehicle, startMin);
  const rebuilt = cheapestInsertion(morning, rest, all, matrix, vehicle, startMin);
  const improved = improve(0, rebuilt, all, matrix, vehicle, startMin);
  const cleared = clearLateness(improved, all, matrix, vehicle, startMin);
  const repaired = walk(cleared, all, matrix, vehicle, startMin);
  if (repaired.violations.length === 0 && repaired.lateStops < current.lateStops) return cleared;
  return order;
}

export function lateWindowsFor(
  walked: { stops: PlannedStop[] },
  stops: RoutingStop[],
  matrix: TravelMatrix,
  vehicle: Vehicle,
  startMin: number,
): LateWindow[] {
  const byIdStop = new Map(stops.map((stop) => [stop.id, stop]));
  const windows: LateWindow[] = [];
  for (const planned of walked.stops) {
    if (planned.lateMin <= 0 || planned.kind === "depot_unload") continue;
    const stop = byIdStop.get(planned.id);
    if (!stop || stop.windowEndMin == null) continue;
    const earliest = walk([stop], stops, matrix, vehicle, startMin);
    const first = earliest.stops.find((row) => row.id === stop.id);
    const serviceStart = first ? first.etaMin + first.waitMin : Number.POSITIVE_INFINITY;
    windows.push({
      id: stop.id,
      lateMin: planned.lateMin,
      windowEndMin: stop.windowEndMin,
      infeasible: serviceStart > stop.windowEndMin + 1e-6,
    });
  }
  return windows;
}

export function optimizeRoute(input: OptimizeInput): RoutePlan {
  const stops = applyServiceModel(input.stops, input.etaModel);
  const matrix = applyDriveModel(matrixFor({ ...input, stops }), stops, input.etaModel);
  const locked = stops.filter((stop) => isLocked(stop.status)).sort(compareFinishedStops);
  const free = stops.filter((stop) => !isLocked(stop.status));
  const startMin = input.vehicle.shiftStartMin;
  const constructed = cheapestInsertion(locked, free, stops, matrix, input.vehicle, startMin);
  const improved = improve(locked.length, constructed, stops, matrix, input.vehicle, startMin);
  const tightened = reduceLateness(locked.length, improved, stops, matrix, input.vehicle, startMin);
  const repaired = repairLateReturns(locked, tightened, stops, matrix, input.vehicle, startMin);
  const walked = walk(repaired, stops, matrix, input.vehicle, startMin);
  const depot = input.depot;
  for (const stop of walked.stops) {
    if (stop.kind === "depot_unload") {
      stop.lat = depot.lat;
      stop.lng = depot.lng;
    }
  }
  return withDueBack({
    serviceDate: input.serviceDate,
    sequence: walked.stops,
    distanceMeters: walked.meters,
    durationSeconds: walked.driveSec + walked.serviceSec + walked.waitSec,
    driveSeconds: walked.driveSec,
    serviceSeconds: walked.serviceSec,
    waitSeconds: walked.waitSec,
    lateStops: walked.lateStops,
    onTimeStops: walked.onTimeStops,
    feasible: walked.violations.length === 0,
    violations: walked.violations,
    lateWindows: lateWindowsFor(walked, stops, matrix, input.vehicle, startMin),
    matrixSource: matrix.source,
    peakBags: walked.peakBags,
    peakParcels: walked.peakParcels,
    dueBackOrder: [],
  }, stops);
}

export function naivePlan(input: OptimizeInput): RoutePlan {
  const matrix = matrixFor(input);
  const order = input.stops.slice().sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || byId(a, b));
  const walked = walk(order, input.stops, matrix, input.vehicle, input.vehicle.shiftStartMin);
  for (const stop of walked.stops) {
    if (stop.kind === "depot_unload") {
      stop.lat = input.depot.lat;
      stop.lng = input.depot.lng;
    }
  }
  return withDueBack({
    serviceDate: input.serviceDate,
    sequence: walked.stops,
    distanceMeters: walked.meters,
    durationSeconds: walked.driveSec + walked.serviceSec + walked.waitSec,
    driveSeconds: walked.driveSec,
    serviceSeconds: walked.serviceSec,
    waitSeconds: walked.waitSec,
    lateStops: walked.lateStops,
    onTimeStops: walked.onTimeStops,
    feasible: walked.violations.length === 0,
    violations: walked.violations,
    lateWindows: lateWindowsFor(walked, input.stops, matrix, input.vehicle, input.vehicle.shiftStartMin),
    matrixSource: matrix.source,
    peakBags: walked.peakBags,
    peakParcels: walked.peakParcels,
    dueBackOrder: [],
  }, input.stops);
}

export interface EvaluatedOrder {
  stops: PlannedStop[];
  meters: number;
  driveSec: number;
  serviceSec: number;
  waitSec: number;
  lateStops: number;
  onTimeStops: number;
  peakBags: number;
  peakParcels: number;
  finishMin: number;
  violations: string[];
}

/** Score one stop order. Live reoptimization passes a mid-route start. */
export function evaluateOrder(
  order: RoutingStop[],
  all: RoutingStop[],
  matrix: TravelMatrix,
  vehicle: Vehicle,
  startMin: number,
  start?: WalkStart,
): EvaluatedOrder {
  return walk(order, all, matrix, vehicle, startMin, start);
}

export { DEPOT_ID };
