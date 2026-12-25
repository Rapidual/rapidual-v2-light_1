/**
 * Live disruption recovery. Re-dispatch remaining work and refresh ETAs when a
 * driver goes offline, runs more than 15 minutes late, a store cancels, or a
 * customer reschedules. Completed stops stay put. No driver offer is created.
 * The switch defaults off.
 */
import {
  DRIVER_LATE_RECOVERY_MIN,
  OC_PILOT_10X_ON_TIME_PCT,
  OC_PILOT_10X_SOLVER_BUDGET_MS,
  ROUTING_RECOVERY_DEFAULT_ENABLED,
} from "./constants.ts";
import { isDrivingDay } from "./calendar.ts";
import { storeOrderKey } from "./constraints.ts";
import { dispatchDay, type DispatchDriver } from "./dispatch.ts";
import { ocPilot10xDay } from "./fixtures/ocPilot10x.ts";
import { milesBetween } from "./geo.ts";
import { scorePlan } from "./metrics.ts";
import { optimizeRoute } from "./optimize.ts";
import { reoptimizeRoute } from "./reoptimize.ts";
import type { LatLng, RoutePlan, RoutingStop, Vehicle } from "./types.ts";

export type DisruptionKind =
  | "driver_offline"
  | "driver_late"
  | "store_unavailable"
  | "customer_reschedule";

export interface RecoveryDriver {
  driverId: string;
  vehicle: Vehicle;
  /** False when the driver dropped mid-route. Default true. */
  online?: boolean;
  currentStopId?: string | null;
  origin?: LatLng | null;
}

export type RecoveryStop = RoutingStop & {
  assignedDriverId?: string | null;
};

export interface Disruption {
  kind: DisruptionKind;
  driverId?: string;
  /** Minutes behind the live plan. Recovery starts when this is greater than 15. */
  lateMin?: number;
  retailOrderId?: string;
  shopOrderId?: string;
  stopId?: string;
  orderId?: string;
  windowStartMin?: number | null;
  windowEndMin?: number | null;
  /** When the customer moves the job to another day, remaining stops leave today. */
  serviceDate?: string;
}

export interface RecoverInput {
  /** Defaults to false. Recovery does not run until this is true. */
  enabled?: boolean;
  serviceDate: string;
  depot: LatLng;
  nowMin: number;
  stops: RecoveryStop[];
  drivers: RecoveryDriver[];
  disruptions?: Disruption[];
  intakeBags?: number;
  plans?: Record<string, RoutePlan>;
}

export interface RecoveredAssignment {
  driverId: string;
  stopIds: string[];
  completedStopIds: string[];
  remainingStopIds: string[];
  plan: RoutePlan;
  online: boolean;
}

export interface RecoverResult {
  enabled: boolean;
  recovered: boolean;
  reason: string;
  serviceDate: string;
  assignments: RecoveredAssignment[];
  held: { stopId: string; reason: string }[];
  cancelledStopIds: string[];
  rescheduledStopIds: string[];
  movedStopIds: string[];
  completedStopsUnchanged: boolean;
  onTimePct: number | null;
  lateStops: number;
  offers_created: false;
  assignments_written: false;
  feasible: boolean;
}

export interface OcStressReport {
  serviceDate: string;
  stops: number;
  drivers: number;
  loadMs: number;
  chaosMs: number;
  loadOnTimePct: number | null;
  chaosOnTimePct: number | null;
  loadLateStops: number;
  chaosLateStops: number;
  solverBudgetMs: number;
  onTimeFloorPct: number;
  loadWithinBudget: boolean;
  chaosWithinBudget: boolean;
  recoveryEnabledByDefault: boolean;
  offersCreated: false;
  completedStopsUnchanged: boolean;
  passed: boolean;
}

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isDone(status: string | null | undefined): boolean {
  return status === "completed" || status === "done";
}

function isSkipped(status: string | null | undefined): boolean {
  return status === "exception" || status === "skipped" || status === "cancelled";
}

function isOpen(stop: RecoveryStop): boolean {
  return !isDone(stop.status) && !isSkipped(stop.status);
}

/** True only when app_settings.routing_recovery.enabled is true. Missing means off. */
export function routingRecoveryEnabled(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return (value as { enabled?: unknown }).enabled === true;
}

function cloneStops(stops: RecoveryStop[]): RecoveryStop[] {
  return stops.map((stop) => ({ ...stop }));
}

function completedSnapshot(stops: RecoveryStop[]): Map<string, { driverId: string | null; completedAt: string | null; status: string | null }> {
  const snap = new Map<string, { driverId: string | null; completedAt: string | null; status: string | null }>();
  for (const stop of stops) {
    if (!isDone(stop.status)) continue;
    snap.set(stop.id, {
      driverId: stop.assignedDriverId ?? null,
      completedAt: stop.completedAt ?? null,
      status: stop.status ?? null,
    });
  }
  return snap;
}

function completedUnchanged(
  before: Map<string, { driverId: string | null; completedAt: string | null; status: string | null }>,
  stops: RecoveryStop[],
): boolean {
  for (const [id, prior] of before) {
    const stop = stops.find((item) => item.id === id);
    if (!stop) return false;
    if (!isDone(stop.status)) return false;
    if ((stop.assignedDriverId ?? null) !== prior.driverId) return false;
    if ((stop.completedAt ?? null) !== prior.completedAt) return false;
    if ((stop.status ?? null) !== prior.status) return false;
  }
  return true;
}

function jobKey(stop: RoutingStop): string {
  const store = storeOrderKey(stop);
  if (store) return store;
  if (stop.orderId) return `laundry:${stop.orderId}:${stop.kind}`;
  return `stop:${stop.id}`;
}

function emptyPlan(serviceDate: string): RoutePlan {
  return {
    serviceDate,
    sequence: [],
    distanceMeters: 0,
    durationSeconds: 0,
    driveSeconds: 0,
    serviceSeconds: 0,
    waitSeconds: 0,
    lateStops: 0,
    onTimeStops: 0,
    feasible: true,
    violations: [],
    lateWindows: [],
    matrixSource: "fallback",
    peakBags: 0,
    peakParcels: 0,
    dueBackOrder: [],
  };
}

function disabledResult(input: RecoverInput, reason: string): RecoverResult {
  const assignments = input.drivers
    .slice()
    .sort((a, b) => byId(a.driverId, b.driverId))
    .map((driver) => {
      const owned = input.stops.filter((stop) => stop.assignedDriverId === driver.driverId);
      return {
        driverId: driver.driverId,
        stopIds: owned.map((stop) => stop.id).sort(byId),
        completedStopIds: owned.filter((stop) => isDone(stop.status)).map((stop) => stop.id).sort(byId),
        remainingStopIds: owned.filter(isOpen).map((stop) => stop.id).sort(byId),
        plan: input.plans?.[driver.driverId] ?? emptyPlan(input.serviceDate),
        online: driver.online !== false,
      };
    });
  return {
    enabled: false,
    recovered: false,
    reason,
    serviceDate: input.serviceDate,
    assignments,
    held: [],
    cancelledStopIds: [],
    rescheduledStopIds: [],
    movedStopIds: [],
    completedStopsUnchanged: true,
    onTimePct: null,
    lateStops: 0,
    offers_created: false,
    assignments_written: false,
    feasible: false,
  };
}

function driverLatenessMin(
  driver: RecoveryDriver,
  stops: RecoveryStop[],
  plan: RoutePlan | undefined,
  nowMin: number,
): number {
  const openIds = new Set(stops.filter((stop) => stop.assignedDriverId === driver.driverId && isOpen(stop)).map((stop) => stop.id));
  if (openIds.size === 0) return 0;
  let late = 0;
  if (plan) {
    for (const planned of plan.sequence) {
      if (!openIds.has(planned.id)) continue;
      late = Math.max(late, planned.lateMin);
      if (nowMin > planned.etaMin) late = Math.max(late, nowMin - planned.etaMin);
    }
  }
  return late;
}

function orderKeysForStore(stops: RecoveryStop[], disruption: Disruption): Set<string> {
  const keys = new Set<string>();
  if (disruption.retailOrderId) keys.add(`retail:${disruption.retailOrderId}`);
  if (disruption.shopOrderId) keys.add(`shop:${disruption.shopOrderId}`);
  if (disruption.stopId) {
    const hit = stops.find((stop) => stop.id === disruption.stopId);
    const key = hit ? storeOrderKey(hit) : undefined;
    if (key) keys.add(key);
  }
  return keys;
}

function applyStoreUnavailable(stops: RecoveryStop[], disruption: Disruption): string[] {
  const keys = orderKeysForStore(stops, disruption);
  const cancelled: string[] = [];
  for (const key of keys) {
    const group = stops.filter((stop) => storeOrderKey(stop) === key);
    const pickupDone = group.some((stop) => stop.kind === "retail_store_pickup" && isDone(stop.status));
    for (const stop of group) {
      if (!isOpen(stop)) continue;
      if (pickupDone && stop.kind === "retail_dropoff") continue;
      stop.status = "cancelled";
      cancelled.push(stop.id);
    }
  }
  return [...new Set(cancelled)].sort(byId);
}

function applyReschedule(
  stops: RecoveryStop[],
  disruption: Disruption,
  serviceDate: string,
): { updated: string[]; held: { stopId: string; reason: string }[] } {
  const updated: string[] = [];
  const held: { stopId: string; reason: string }[] = [];
  const movedDay = disruption.serviceDate && disruption.serviceDate !== serviceDate;
  for (const stop of stops) {
    if (!isOpen(stop)) continue;
    const match = (disruption.stopId && stop.id === disruption.stopId)
      || (disruption.orderId && stop.orderId === disruption.orderId)
      || (disruption.retailOrderId && stop.retailOrderId === disruption.retailOrderId)
      || (disruption.shopOrderId && stop.shopOrderId === disruption.shopOrderId);
    if (!match) continue;
    if (movedDay) {
      stop.status = "exception";
      held.push({ stopId: stop.id, reason: `customer rescheduled to ${disruption.serviceDate}` });
      updated.push(stop.id);
      continue;
    }
    if (disruption.windowStartMin !== undefined) stop.windowStartMin = disruption.windowStartMin;
    if (disruption.windowEndMin !== undefined) stop.windowEndMin = disruption.windowEndMin;
    updated.push(stop.id);
  }
  return { updated: [...new Set(updated)].sort(byId), held };
}

function centroid(stops: RecoveryStop[], depot: LatLng): LatLng {
  const open = stops.filter(isOpen);
  if (open.length === 0) return depot;
  return {
    lat: open.reduce((sum, stop) => sum + stop.lat, 0) / open.length,
    lng: open.reduce((sum, stop) => sum + stop.lng, 0) / open.length,
  };
}

function bagLoad(stops: RecoveryStop[]): number {
  return stops
    .filter((stop) => isOpen(stop) && (stop.kind === "laundry_return" || stop.kind === "laundry_pickup"))
    .reduce((sum, stop) => sum + stop.units, 0);
}

function parcelLoad(stops: RecoveryStop[]): number {
  return stops
    .filter((stop) => isOpen(stop) && (stop.kind === "retail_store_pickup" || stop.kind === "retail_dropoff"))
    .reduce((sum, stop) => sum + stop.units, 0);
}

function seedAssignments(input: RecoverInput, stops: RecoveryStop[]): void {
  const known = new Set(input.drivers.map((driver) => driver.driverId));
  const unassigned = stops.filter((stop) => isOpen(stop) && (!stop.assignedDriverId || !known.has(stop.assignedDriverId)));
  if (unassigned.length === 0) return;
  const dispatched = dispatchDay({
    serviceDate: input.serviceDate,
    depot: input.depot,
    stops: unassigned,
    drivers: input.drivers.filter((driver) => driver.online !== false).map((driver) => ({
      driverId: driver.driverId,
      vehicle: driver.vehicle,
      currentStopId: driver.currentStopId,
      origin: driver.origin,
    })),
    intakeBags: input.intakeBags,
  });
  const owner = new Map<string, string>();
  for (const row of dispatched.assignments) {
    for (const id of row.stopIds) owner.set(id, row.driverId);
  }
  for (const stop of stops) {
    const driverId = owner.get(stop.id);
    if (driverId) stop.assignedDriverId = driverId;
  }
}

function placeJobs(
  jobs: RecoveryStop[][],
  drivers: RecoveryDriver[],
  stops: RecoveryStop[],
  depot: LatLng,
): void {
  const online = drivers.filter((driver) => driver.online !== false);
  if (online.length === 0) {
    for (const job of jobs) {
      for (const stop of job) stop.assignedDriverId = null;
    }
    return;
  }
  const ordered = jobs.slice().sort((a, b) => byId(jobKey(a[0]!), jobKey(b[0]!)));
  for (const job of ordered) {
    const ranked = online.slice().sort((a, b) => {
      const aStops = stops.filter((stop) => stop.assignedDriverId === a.driverId && isOpen(stop));
      const bStops = stops.filter((stop) => stop.assignedDriverId === b.driverId && isOpen(stop));
      const aPoint = centroid(aStops, depot);
      const bPoint = centroid(bStops, depot);
      const jobPoint = { lat: job[0]!.lat, lng: job[0]!.lng };
      const dist = milesBetween(aPoint, jobPoint) - milesBetween(bPoint, jobPoint);
      if (Math.abs(dist) > 1e-6) return dist;
      if (aStops.length !== bStops.length) return aStops.length - bStops.length;
      return byId(a.driverId, b.driverId);
    });
    const extraBags = job.filter((stop) => stop.kind === "laundry_pickup" || stop.kind === "laundry_return").reduce((sum, stop) => sum + stop.units, 0);
    const extraParcels = job.filter((stop) => stop.kind === "retail_store_pickup" || stop.kind === "retail_dropoff").reduce((sum, stop) => sum + stop.units, 0);
    const target = ranked.find((driver) => {
      const owned = stops.filter((stop) => stop.assignedDriverId === driver.driverId);
      return bagLoad(owned) + extraBags <= driver.vehicle.bags && parcelLoad(owned) + extraParcels <= driver.vehicle.parcels;
    }) ?? ranked[0]!;
    for (const stop of job) stop.assignedDriverId = target.driverId;
  }
}

function remainingPlan(
  input: RecoverInput,
  driver: RecoveryDriver,
  owned: RecoveryStop[],
): RoutePlan {
  const live = owned.filter((stop) => !isSkipped(stop.status));
  if (live.length === 0) return emptyPlan(input.serviceDate);
  if (driver.online === false) {
    const completed = live.filter((stop) => isDone(stop.status));
    if (completed.length === 0) return emptyPlan(input.serviceDate);
    return optimizeRoute({
      depot: input.depot,
      stops: completed,
      vehicle: driver.vehicle,
      serviceDate: input.serviceDate,
    });
  }
  const result = reoptimizeRoute({
    depot: input.depot,
    stops: live,
    vehicle: driver.vehicle,
    serviceDate: input.serviceDate,
    nowMin: input.nowMin,
    trigger: "late",
    currentStopId: driver.currentStopId,
    origin: driver.origin,
    cachedPlan: input.plans?.[driver.driverId] ?? null,
    offline: true,
  });
  return result.plan;
}

function onTimeAcross(assignments: RecoveredAssignment[], stops: RecoveryStop[]): { onTimePct: number | null; lateStops: number } {
  let onTime = 0;
  let late = 0;
  for (const row of assignments) {
    const owned = stops.filter((stop) => row.stopIds.includes(stop.id));
    const score = scorePlan(row.plan, owned);
    onTime += score.onTimeStops;
    late += score.lateStops;
  }
  const timed = onTime + late;
  return {
    onTimePct: timed > 0 ? Number(((onTime / timed) * 100).toFixed(1)) : null,
    lateStops: late,
  };
}

/**
 * Recover a live day after a disruption. Off unless enabled is true.
 * Completed stops keep their driver, status, and completion time.
 * Does not write assignments and does not create offers.
 */
export function recoverDisruptions(input: RecoverInput): RecoverResult {
  const enabled = input.enabled === true;
  if (!enabled) return disabledResult(input, "routing_recovery is off");
  if (!isDrivingDay(input.serviceDate) || input.drivers.length === 0) {
    return {
      ...disabledResult(input, input.drivers.length === 0 ? "no driver shift" : "closed date"),
      enabled: true,
    };
  }

  const original = cloneStops(input.stops);
  const before = completedSnapshot(original);
  const stops = cloneStops(input.stops);
  seedAssignments(input, stops);

  const drivers = input.drivers.map((driver) => ({ ...driver, online: driver.online !== false }));
  const disruptions = [...(input.disruptions ?? [])];

  for (const driver of drivers) {
    if (driver.online === false && !disruptions.some((item) => item.kind === "driver_offline" && item.driverId === driver.driverId)) {
      disruptions.push({ kind: "driver_offline", driverId: driver.driverId });
    }
    const lateMin = driverLatenessMin(driver, stops, input.plans?.[driver.driverId], input.nowMin);
    if (lateMin > DRIVER_LATE_RECOVERY_MIN && !disruptions.some((item) => item.kind === "driver_late" && item.driverId === driver.driverId)) {
      disruptions.push({ kind: "driver_late", driverId: driver.driverId, lateMin });
    }
  }

  const cancelledStopIds: string[] = [];
  const rescheduledStopIds: string[] = [];
  const held: { stopId: string; reason: string }[] = [];
  const spillDrivers = new Set<string>();

  for (const disruption of disruptions) {
    if (disruption.kind === "store_unavailable") {
      cancelledStopIds.push(...applyStoreUnavailable(stops, disruption));
    } else if (disruption.kind === "customer_reschedule") {
      const applied = applyReschedule(stops, disruption, input.serviceDate);
      rescheduledStopIds.push(...applied.updated);
      held.push(...applied.held);
    } else if (disruption.kind === "driver_offline" && disruption.driverId) {
      const driver = drivers.find((item) => item.driverId === disruption.driverId);
      if (driver) driver.online = false;
      spillDrivers.add(disruption.driverId);
    } else if (disruption.kind === "driver_late" && disruption.driverId) {
      const lateMin = disruption.lateMin ?? driverLatenessMin(
        drivers.find((item) => item.driverId === disruption.driverId) ?? { driverId: disruption.driverId, vehicle: drivers[0]!.vehicle },
        stops,
        input.plans?.[disruption.driverId],
        input.nowMin,
      );
      if (lateMin > DRIVER_LATE_RECOVERY_MIN) spillDrivers.add(disruption.driverId);
    }
  }

  const movedStopIds: string[] = [];
  const freed: RecoveryStop[][] = [];
  const freedKeys = new Set<string>();

  for (const driverId of [...spillDrivers].sort(byId)) {
    const driver = drivers.find((item) => item.driverId === driverId);
    const keepCurrent = driver?.online !== false && driver?.currentStopId;
    const remaining = stops.filter((stop) => stop.assignedDriverId === driverId && isOpen(stop));
    const jobs = new Map<string, RecoveryStop[]>();
    for (const stop of remaining) {
      if (keepCurrent && stop.id === driver?.currentStopId) continue;
      const key = jobKey(stop);
      const list = jobs.get(key) ?? [];
      list.push(stop);
      jobs.set(key, list);
    }
    for (const [key, job] of jobs) {
      if (freedKeys.has(key)) continue;
      freedKeys.add(key);
      for (const stop of job) {
        movedStopIds.push(stop.id);
        stop.assignedDriverId = null;
      }
      freed.push(job);
    }
  }

  placeJobs(freed, drivers, stops, input.depot);

  const assignments: RecoveredAssignment[] = drivers
    .slice()
    .sort((a, b) => byId(a.driverId, b.driverId))
    .map((driver) => {
      const owned = stops.filter((stop) => stop.assignedDriverId === driver.driverId && !isSkipped(stop.status));
      const plan = remainingPlan(input, driver, owned);
      return {
        driverId: driver.driverId,
        stopIds: owned.map((stop) => stop.id).sort(byId),
        completedStopIds: owned.filter((stop) => isDone(stop.status)).map((stop) => stop.id).sort(byId),
        remainingStopIds: owned.filter(isOpen).map((stop) => stop.id).sort(byId),
        plan,
        online: driver.online !== false,
      };
    });

  for (const stop of stops) {
    if (!isOpen(stop) || stop.assignedDriverId) continue;
    held.push({ stopId: stop.id, reason: "no online driver" });
  }

  const scored = onTimeAcross(assignments, stops);
  const feasible = assignments.every((row) => row.online === false || row.plan.feasible)
    && held.filter((row) => row.reason === "no online driver").length === 0;

  return {
    enabled: true,
    recovered: true,
    reason: "recovered",
    serviceDate: input.serviceDate,
    assignments,
    held,
    cancelledStopIds: [...new Set(cancelledStopIds)].sort(byId),
    rescheduledStopIds: [...new Set(rescheduledStopIds)].sort(byId),
    movedStopIds: [...new Set(movedStopIds)].sort(byId),
    completedStopsUnchanged: completedUnchanged(before, stops),
    onTimePct: scored.onTimePct,
    lateStops: scored.lateStops,
    offers_created: false,
    assignments_written: false,
    feasible,
  };
}

function liveStopsFromDispatch(
  stops: RoutingStop[],
  assignments: { driverId: string; stopIds: string[]; plan: RoutePlan }[],
): { stops: RecoveryStop[]; plans: Record<string, RoutePlan>; drivers: RecoveryDriver[]; nowMin: number } {
  const owner = new Map<string, string>();
  const plans: Record<string, RoutePlan> = {};
  for (const row of assignments) {
    plans[row.driverId] = row.plan;
    for (const id of row.stopIds) owner.set(id, row.driverId);
  }
  const live: RecoveryStop[] = stops.map((stop) => ({ ...stop, assignedDriverId: owner.get(stop.id) ?? null }));
  let nowMin = 8 * 60;
  const drivers: RecoveryDriver[] = assignments.map((row) => {
    const first = row.plan.sequence.find((stop) => stop.kind !== "depot_unload");
    if (first) {
      const stop = live.find((item) => item.id === first.id);
      if (stop) {
        stop.status = "completed";
        stop.completedAt = "2026-12-28T16:20:00.000Z";
        nowMin = Math.max(nowMin, first.etaMin + 4);
      }
    }
    const next = row.plan.sequence.find((stop) => stop.kind !== "depot_unload" && stop.id !== first?.id);
    if (next) {
      const stop = live.find((item) => item.id === next.id);
      if (stop) stop.status = "enroute";
    }
    return {
      driverId: row.driverId,
      vehicle: ocPilot10xDay().vehicle,
      online: true,
      currentStopId: next?.id ?? null,
      origin: first ? { lat: first.lat, lng: first.lng } : null,
    };
  });
  return { stops: live, plans, drivers, nowMin };
}

/** Plan the 10x OC day, then recover a mid-route chaos set. Fixture numbers, not hosted stops. */
export function runOcPilot10xStress(): OcStressReport {
  const day = ocPilot10xDay();
  const dispatchDrivers: DispatchDriver[] = day.drivers.map((driver) => ({
    driverId: driver.driverId,
    vehicle: driver.vehicle,
  }));

  const loadStart = Date.now();
  const planned = dispatchDay({
    serviceDate: day.serviceDate,
    depot: day.depot,
    stops: day.stops,
    drivers: dispatchDrivers,
    intakeBags: day.intakeBags,
  });
  const loadMs = Date.now() - loadStart;
  let loadOnTime = 0;
  let loadLate = 0;
  for (const row of planned.assignments) {
    const owned = day.stops.filter((stop) => row.stopIds.includes(stop.id));
    const score = scorePlan(row.plan, owned);
    loadOnTime += score.onTimeStops;
    loadLate += score.lateStops;
  }
  const loadTimed = loadOnTime + loadLate;
  const loadOnTimePct = loadTimed > 0 ? Number(((loadOnTime / loadTimed) * 100).toFixed(1)) : null;

  const live = liveStopsFromDispatch(day.stops, planned.assignments);
  const offlineId = live.drivers[0]!.driverId;
  const lateId = live.drivers[1]!.driverId;
  const storeStop = live.stops.find((stop) => stop.kind === "retail_store_pickup" && stop.assignedDriverId === live.drivers[2]!.driverId && isOpen(stop));
  const pickup = live.stops.find((stop) => stop.kind === "laundry_pickup" && stop.assignedDriverId === live.drivers[3]!.driverId && isOpen(stop));

  const chaosStart = Date.now();
  const recovered = recoverDisruptions({
    enabled: true,
    serviceDate: day.serviceDate,
    depot: day.depot,
    nowMin: live.nowMin + 20,
    stops: live.stops,
    drivers: live.drivers.map((driver) => driver.driverId === offlineId ? { ...driver, online: false } : driver),
    plans: live.plans,
    intakeBags: day.intakeBags,
    disruptions: [
      { kind: "driver_offline", driverId: offlineId },
      { kind: "driver_late", driverId: lateId, lateMin: 20 },
      ...(storeStop?.retailOrderId ? [{ kind: "store_unavailable" as const, retailOrderId: storeStop.retailOrderId }] : []),
      ...(pickup ? [{
        kind: "customer_reschedule" as const,
        stopId: pickup.id,
        windowStartMin: 14 * 60,
        windowEndMin: 17 * 60,
      }] : []),
    ],
  });
  const chaosMs = Date.now() - chaosStart;

  const loadWithinBudget = loadMs <= OC_PILOT_10X_SOLVER_BUDGET_MS;
  const chaosWithinBudget = chaosMs <= OC_PILOT_10X_SOLVER_BUDGET_MS;
  const passed = day.stops.length >= 500
    && day.drivers.length >= 20
    && (loadOnTimePct ?? 0) >= OC_PILOT_10X_ON_TIME_PCT
    && (recovered.onTimePct ?? 0) >= OC_PILOT_10X_ON_TIME_PCT
    && loadWithinBudget
    && chaosWithinBudget
    && recovered.completedStopsUnchanged
    && recovered.offers_created === false
    && ROUTING_RECOVERY_DEFAULT_ENABLED === false;

  return {
    serviceDate: day.serviceDate,
    stops: day.stops.length,
    drivers: day.drivers.length,
    loadMs,
    chaosMs,
    loadOnTimePct,
    chaosOnTimePct: recovered.onTimePct,
    loadLateStops: loadLate,
    chaosLateStops: recovered.lateStops,
    solverBudgetMs: OC_PILOT_10X_SOLVER_BUDGET_MS,
    onTimeFloorPct: OC_PILOT_10X_ON_TIME_PCT,
    loadWithinBudget,
    chaosWithinBudget,
    recoveryEnabledByDefault: ROUTING_RECOVERY_DEFAULT_ENABLED,
    offersCreated: false,
    completedStopsUnchanged: recovered.completedStopsUnchanged,
    passed,
  };
}
