import { returnDate, isDrivingDay } from "./calendar.ts";
import { DEFAULT_INTAKE_BAGS } from "./constants.ts";
import { storeOrderKey } from "./constraints.ts";
import { metersToMiles } from "./metrics.ts";
import { optimizeRoute } from "./optimize.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import type { LatLng, RoutePlan, RoutingStop, Vehicle } from "./types.ts";

export interface DispatchDriver {
  driverId: string;
  vehicle: Vehicle;
  /** Current stop stays on this driver and stays first. Other remaining stops may move. */
  currentStopId?: string | null;
  origin?: LatLng | null;
  /** Hub this driver starts from. Used only when multi-hub routing is on. */
  hubId?: string | null;
}

export interface DispatchInput {
  serviceDate: string;
  depot: LatLng;
  stops: RoutingStop[];
  drivers: DispatchDriver[];
  intakeBags?: number;
  /**
   * Throughput due-back dates keyed by order id or return stop id.
   * When set, a laundry return waits for that date instead of the next driving day alone.
   */
  returnReadyByOrder?: Record<string, string>;
}

export interface DispatchAssignment {
  driverId: string;
  stopIds: string[];
  plan: RoutePlan;
  stops: number;
  minutes: number;
  pickupBags: number;
  currentStopId: string | null;
  keptCurrent: boolean;
  shiftStartMin: number;
  shiftEndMin: number;
}

export interface HeldStop {
  stopId: string;
  reason: string;
}

export interface DispatchResult {
  serviceDate: string;
  assignments: DispatchAssignment[];
  held: HeldStop[];
  intakeBags: number;
  intakeUsed: number;
  stopSpread: number;
  minuteSpread: number;
  feasible: boolean;
}

export interface FleetReplayRow {
  drivers: number;
  miles: number;
  hours: number;
  stops: number;
  stopsPerHour: number;
  onTimePct: number;
  lateStops: number;
  stopSpread: number;
  minuteSpread: number;
  intakeUsed: number;
  held: number;
  feasible: boolean;
  perDriver: {
    driverId: string;
    stops: number;
    minutes: number;
    miles: number;
    onTime: number;
    late: number;
  }[];
}

function jobKey(stop: RoutingStop): string {
  const store = storeOrderKey(stop);
  if (store) return store;
  if (stop.orderId) return `laundry:${stop.orderId}:${stop.kind}`;
  return `stop:${stop.id}`;
}

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function shiftMinutes(vehicle: Vehicle): number {
  return Math.max(1, vehicle.shiftEndMin - vehicle.shiftStartMin);
}

function bagLoad(stops: RoutingStop[]): number {
  return stops
    .filter((stop) => stop.kind === "laundry_return" || stop.kind === "laundry_pickup")
    .reduce((sum, stop) => sum + stop.units, 0);
}

function customerSequence(plan: RoutePlan): string[] {
  return plan.sequence.filter((stop) => stop.kind !== "depot_unload").map((stop) => stop.id);
}

function pinCurrent(stops: RoutingStop[], currentStopId: string | null | undefined): RoutingStop[] {
  if (!currentStopId) return stops;
  return stops.map((stop) => (stop.id === currentStopId ? { ...stop, status: "enroute", seq: 0 } : stop));
}

/**
 * Assign a day's stops across drivers. Store pickup and drop stay together.
 * A laundry return waits for wash turnaround. Friday pickups return Monday.
 * Pickup bags cannot exceed WashHQ intake. Work is balanced by stop count against shift length.
 * Each driver's current stop stays on that driver and stays first.
 * Does not write stop assignments and does not create offers.
 */
export function dispatchDay(input: DispatchInput): DispatchResult {
  const intakeBags = input.intakeBags ?? DEFAULT_INTAKE_BAGS;
  const held: HeldStop[] = [];
  if (!isDrivingDay(input.serviceDate) || input.drivers.length === 0) {
    return {
      serviceDate: input.serviceDate,
      assignments: [],
      held: input.stops.map((stop) => ({
        stopId: stop.id,
        reason: input.drivers.length === 0 ? "no driver shift" : "closed date",
      })),
      intakeBags,
      intakeUsed: 0,
      stopSpread: 0,
      minuteSpread: 0,
      feasible: false,
    };
  }

  const jobs = new Map<string, RoutingStop[]>();
  for (const stop of input.stops) {
    if (stop.kind === "laundry_return" && stop.pickupDate) {
      const modeled = input.returnReadyByOrder?.[stop.orderId ?? ""] ?? input.returnReadyByOrder?.[stop.id];
      const ready = modeled ?? returnDate(stop.pickupDate);
      if (ready !== input.serviceDate) {
        held.push({ stopId: stop.id, reason: `wash turnaround, returns ${ready}` });
        continue;
      }
    }
    const key = jobKey(stop);
    const list = jobs.get(key) ?? [];
    list.push(stop);
    jobs.set(key, list);
  }

  const buckets = input.drivers
    .slice()
    .sort((a, b) => byId(a.driverId, b.driverId))
    .map((driver) => ({
      driver,
      stops: [] as RoutingStop[],
      pickupBags: 0,
      pinned: new Set<string>(),
    }));

  const pinnedJobs = new Set<string>();
  for (const bucket of buckets) {
    const currentId = bucket.driver.currentStopId;
    if (!currentId) continue;
    const current = input.stops.find((stop) => stop.id === currentId);
    if (!current) continue;
    const key = jobKey(current);
    if (pinnedJobs.has(key)) continue;
    const job = jobs.get(key);
    if (!job) continue;
    bucket.stops.push(...job);
    bucket.pickupBags += job.filter((stop) => stop.kind === "laundry_pickup").reduce((sum, stop) => sum + stop.units, 0);
    for (const stop of job) bucket.pinned.add(stop.id);
    pinnedJobs.add(key);
  }

  const ordered = [...jobs.entries()]
    .filter(([key]) => !pinnedJobs.has(key))
    .sort((a, b) => byId(a[0], b[0]));

  let intakeUsed = buckets.reduce((sum, bucket) => sum + bucket.pickupBags, 0);
  for (const [, stops] of ordered) {
    const pickupBags = stops.filter((stop) => stop.kind === "laundry_pickup").reduce((sum, stop) => sum + stop.units, 0);
    if (intakeUsed + pickupBags > intakeBags) {
      for (const stop of stops) held.push({ stopId: stop.id, reason: "WashHQ intake" });
      continue;
    }
    const extraBags = pickupBags + stops.filter((stop) => stop.kind === "laundry_return").reduce((sum, stop) => sum + stop.units, 0);
    const ranked = buckets.slice().sort((a, b) => {
      const loadA = a.stops.length / shiftMinutes(a.driver.vehicle);
      const loadB = b.stops.length / shiftMinutes(b.driver.vehicle);
      if (loadA !== loadB) return loadA - loadB;
      return a.stops.length - b.stops.length || byId(a.driver.driverId, b.driver.driverId);
    });
    const target = ranked.find((bucket) => bagLoad(bucket.stops) + extraBags <= bucket.driver.vehicle.bags) ?? ranked[0]!;
    target.stops.push(...stops);
    target.pickupBags += pickupBags;
    intakeUsed += pickupBags;
  }

  const planFor = (bucket: (typeof buckets)[number]) => optimizeRoute({
    depot: input.depot,
    stops: pinCurrent(bucket.stops, bucket.driver.currentStopId),
    vehicle: bucket.driver.vehicle,
    origin: bucket.driver.origin,
    serviceDate: input.serviceDate,
  });

  let repairs = 0;
  while (repairs < 40) {
    const over = buckets.find((bucket) => planFor(bucket).violations.includes("shift end"));
    if (!over) break;
    const movable = over.stops.filter((stop) => !over.pinned.has(stop.id));
    if (movable.length === 0) break;
    const job = jobs.get(jobKey(movable[movable.length - 1]!)) ?? [];
    if (job.length === 0 || job.some((stop) => over.pinned.has(stop.id))) break;
    const jobIds = new Set(job.map((stop) => stop.id));
    const receiver = buckets
      .filter((other) => other !== over)
      .sort((a, b) => {
        const roomA = shiftMinutes(a.driver.vehicle) - a.stops.length;
        const roomB = shiftMinutes(b.driver.vehicle) - b.stops.length;
        if (roomA !== roomB) return roomB - roomA;
        return byId(a.driver.driverId, b.driver.driverId);
      })[0];
    if (!receiver) break;
    over.stops = over.stops.filter((stop) => !jobIds.has(stop.id));
    over.pickupBags -= job.filter((stop) => stop.kind === "laundry_pickup").reduce((sum, stop) => sum + stop.units, 0);
    receiver.stops.push(...job);
    receiver.pickupBags += job.filter((stop) => stop.kind === "laundry_pickup").reduce((sum, stop) => sum + stop.units, 0);
    repairs += 1;
  }

  const assignments: DispatchAssignment[] = buckets
    .slice()
    .sort((a, b) => byId(a.driver.driverId, b.driver.driverId))
    .map((bucket) => {
      const currentStopId = bucket.driver.currentStopId ?? null;
      const plan = optimizeRoute({
        depot: input.depot,
        stops: pinCurrent(bucket.stops, currentStopId),
        vehicle: bucket.driver.vehicle,
        origin: bucket.driver.origin,
        serviceDate: input.serviceDate,
      });
      const sequence = customerSequence(plan);
      return {
        driverId: bucket.driver.driverId,
        stopIds: bucket.stops.map((stop) => stop.id).sort(byId),
        plan,
        stops: bucket.stops.length,
        minutes: Number((plan.durationSeconds / 60).toFixed(1)),
        pickupBags: bucket.pickupBags,
        currentStopId,
        keptCurrent: currentStopId ? sequence[0] === currentStopId && bucket.stops.some((stop) => stop.id === currentStopId) : true,
        shiftStartMin: bucket.driver.vehicle.shiftStartMin,
        shiftEndMin: bucket.driver.vehicle.shiftEndMin,
      };
    });

  const stopCounts = assignments.map((row) => row.stops);
  const minutes = assignments.map((row) => row.minutes);
  const stopSpread = stopCounts.length ? Math.max(...stopCounts) - Math.min(...stopCounts) : 0;
  const minuteSpread = minutes.length ? Number((Math.max(...minutes) - Math.min(...minutes)).toFixed(1)) : 0;
  const feasible = held.length === 0 && assignments.every((row) => row.plan.feasible && row.keptCurrent);

  return {
    serviceDate: input.serviceDate,
    assignments,
    held,
    intakeBags,
    intakeUsed,
    stopSpread,
    minuteSpread,
    feasible,
  };
}

/** Replay the OC fixture day with one, two, and three drivers. Numbers are fixture, not hosted stops. */
export function replayOcFleet(driverCounts: number[] = [1, 2, 3]): FleetReplayRow[] {
  const day = ocPilotDay();
  return driverCounts.map((count) => {
    const drivers = Array.from({ length: count }, (_, index) => ({
      driverId: `drv-${String.fromCharCode(97 + index)}`,
      vehicle: PILOT_VEHICLE,
    }));
    const result = dispatchDay({
      serviceDate: day.serviceDate,
      depot: PILOT_DEPOT,
      stops: day.stops,
      drivers,
    });
    const miles = result.assignments.reduce((sum, row) => sum + metersToMiles(row.plan.distanceMeters), 0);
    const hours = result.assignments.reduce((sum, row) => sum + row.plan.durationSeconds / 3600, 0);
    const stops = result.assignments.reduce((sum, row) => sum + row.stops, 0);
    const onTime = result.assignments.reduce((sum, row) => sum + row.plan.onTimeStops, 0);
    const late = result.assignments.reduce((sum, row) => sum + row.plan.lateStops, 0);
    const timed = onTime + late;
    return {
      drivers: count,
      miles: Number(miles.toFixed(2)),
      hours: Number(hours.toFixed(3)),
      stops,
      stopsPerHour: hours > 0 ? Number((stops / hours).toFixed(2)) : 0,
      onTimePct: timed > 0 ? Number(((onTime / timed) * 100).toFixed(1)) : 100,
      lateStops: late,
      stopSpread: result.stopSpread,
      minuteSpread: result.minuteSpread,
      intakeUsed: result.intakeUsed,
      held: result.held.length,
      feasible: result.feasible,
      perDriver: result.assignments.map((row) => ({
        driverId: row.driverId,
        stops: row.stops,
        minutes: row.minutes,
        miles: Number(metersToMiles(row.plan.distanceMeters).toFixed(2)),
        onTime: row.plan.onTimeStops,
        late: row.plan.lateStops,
      })),
    };
  });
}
