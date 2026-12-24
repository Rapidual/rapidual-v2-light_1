import { returnDate, isDrivingDay } from "./calendar.ts";
import { DEFAULT_INTAKE_BAGS } from "./constants.ts";
import { storeOrderKey } from "./constraints.ts";
import { optimizeRoute } from "./optimize.ts";
import type { LatLng, RoutePlan, RoutingStop, Vehicle } from "./types.ts";

export interface DispatchDriver {
  driverId: string;
  vehicle: Vehicle;
}

export interface DispatchInput {
  serviceDate: string;
  depot: LatLng;
  stops: RoutingStop[];
  drivers: DispatchDriver[];
  intakeBags?: number;
}

export interface DispatchAssignment {
  driverId: string;
  stopIds: string[];
  plan: RoutePlan;
  stops: number;
  minutes: number;
  pickupBags: number;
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

function jobKey(stop: RoutingStop): string {
  const store = storeOrderKey(stop);
  if (store) return store;
  if (stop.orderId) return `laundry:${stop.orderId}:${stop.kind}`;
  return `stop:${stop.id}`;
}

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Assign a day's stops across drivers. Store pickup and drop stay together.
 * A laundry return waits for wash turnaround. Friday pickups return Monday.
 * Pickup bags cannot exceed WashHQ intake. Work is balanced by stop count, then minutes.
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
      const ready = returnDate(stop.pickupDate);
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

  const ordered = [...jobs.entries()].sort((a, b) => byId(a[0], b[0]));
  const buckets = input.drivers
    .slice()
    .sort((a, b) => byId(a.driverId, b.driverId))
    .map((driver) => ({ driver, stops: [] as RoutingStop[], pickupBags: 0 }));

  let intakeUsed = 0;
  for (const [, stops] of ordered) {
    const pickupBags = stops.filter((stop) => stop.kind === "laundry_pickup").reduce((sum, stop) => sum + stop.units, 0);
    if (intakeUsed + pickupBags > intakeBags) {
      for (const stop of stops) held.push({ stopId: stop.id, reason: "WashHQ intake" });
      continue;
    }
    buckets.sort((a, b) => a.stops.length - b.stops.length || byId(a.driver.driverId, b.driver.driverId));
    const target = buckets.find((bucket) => {
      const bags = bucket.stops.filter((stop) => stop.kind === "laundry_return" || stop.kind === "laundry_pickup")
        .reduce((sum, stop) => sum + (stop.kind === "laundry_pickup" ? stop.units : 0), bucket.stops.filter((s) => s.kind === "laundry_return").reduce((n, s) => n + s.units, 0));
      return bags + pickupBags + stops.filter((s) => s.kind === "laundry_return").reduce((n, s) => n + s.units, 0) <= bucket.driver.vehicle.bags;
    }) ?? buckets[0]!;
    target.stops.push(...stops);
    target.pickupBags += pickupBags;
    intakeUsed += pickupBags;
  }

  const assignments: DispatchAssignment[] = buckets
    .slice()
    .sort((a, b) => byId(a.driver.driverId, b.driver.driverId))
    .map((bucket) => {
      const plan = optimizeRoute({
        depot: input.depot,
        stops: bucket.stops,
        vehicle: bucket.driver.vehicle,
        serviceDate: input.serviceDate,
      });
      return {
        driverId: bucket.driver.driverId,
        stopIds: bucket.stops.map((stop) => stop.id).sort(byId),
        plan,
        stops: bucket.stops.length,
        minutes: Number((plan.durationSeconds / 60).toFixed(1)),
        pickupBags: bucket.pickupBags,
      };
    });

  const stopCounts = assignments.map((row) => row.stops);
  const minutes = assignments.map((row) => row.minutes);
  const stopSpread = stopCounts.length ? Math.max(...stopCounts) - Math.min(...stopCounts) : 0;
  const minuteSpread = minutes.length ? Number((Math.max(...minutes) - Math.min(...minutes)).toFixed(1)) : 0;
  const feasible = held.length === 0 && assignments.every((row) => row.plan.feasible);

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
