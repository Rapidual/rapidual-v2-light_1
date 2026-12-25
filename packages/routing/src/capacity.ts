import { isDrivingDay } from "./calendar.ts";
import {
  DEFAULT_BAGS,
  DEFAULT_INTAKE_BAGS,
  DEFAULT_PARCELS,
  DEFAULT_SHIFT_START_MIN,
  SCHEDULED_SHIFT_END_MIN,
} from "./constants.ts";
import { dispatchDay, type DispatchDriver, type HeldStop } from "./dispatch.ts";
import { ocPilotVolume, OC_PILOT_VOLUME_DATE, type CapacityVolumeRow } from "./fixtures/ocVolume.ts";
import { PILOT_DEPOT, PILOT_STORE, PILOT_VEHICLE, ZIP_POINTS } from "./fixtures/ocPilot.ts";
import { combineDayScores, scorePlan } from "./metrics.ts";
import type { LatLng, RoutingStop, Vehicle } from "./types.ts";
import type { StoredPickupWindow } from "./windows.ts";
import { stopHasWindow } from "./windows.ts";

/**
 * Pickup windows stored by migration 0043. Fixture simulation uses these when
 * the caller does not send windows. The edge function loads the live setting.
 */
export const STORED_PICKUP_WINDOWS: StoredPickupWindow[] = [
  { startMin: 8 * 60, endMin: 11 * 60 },
  { startMin: 11 * 60, endMin: 14 * 60 },
  { startMin: 14 * 60, endMin: 18 * 60 },
];

export type CapacitySource = "fixture" | "hosted" | "supplied";

export interface CapacityVolumeInput {
  zip: string;
  hour: number;
  laundryPickups?: number;
  laundryReturns?: number;
  retailOrders?: number;
  laundryBags?: number;
  retailParcels?: number;
  laundry_pickups?: number;
  laundry_returns?: number;
  retail_orders?: number;
  laundry_bags?: number;
  retail_parcels?: number;
}

export interface CapacityReport {
  serviceDate: string;
  source: CapacitySource;
  fixture: boolean;
  /** Fixture ZIP points, or hosted stop coordinates. */
  placement: "fixture_zip" | "hosted_coords";
  driversNeeded: number | null;
  hoursNeeded: number | null;
  scheduledHours: number | null;
  onTimePct: number | null;
  onTimeStops: number;
  lateStops: number;
  untimedStops: number;
  orders: number;
  stops: number;
  intakeBags: number;
  intakeUsed: number;
  held: HeldStop[];
  feasible: boolean;
  matrixSource: "fallback";
  volume: CapacityVolumeRow[];
  gap: string | null;
}

export interface CapacityInput {
  serviceDate: string;
  volume?: CapacityVolumeInput[];
  stops?: RoutingStop[];
  depot?: LatLng;
  vehicle?: Vehicle;
  intakeBags?: number;
  windows?: StoredPickupWindow[];
  minOnTimePct?: number | null;
  maxDrivers?: number;
  source?: CapacitySource;
}

export type CapacityMode =
  | { mode: "fixture" }
  | { mode: "hosted"; serviceDate: string }
  | { mode: "supplied"; serviceDate: string }
  | { mode: "error"; error: string };

function count(value: unknown, fallback = 0): number | null {
  if (value == null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

export function normalizeVolumeRow(row: CapacityVolumeInput): CapacityVolumeRow | { error: string } {
  if (typeof row.zip !== "string" || !ZIP_POINTS[row.zip]) {
    return { error: `unknown ZIP ${String(row.zip)}` };
  }
  if (!Number.isInteger(row.hour) || row.hour < 0 || row.hour > 23) {
    return { error: `bad hour for ${row.zip}` };
  }
  const laundryPickups = count(row.laundryPickups ?? row.laundry_pickups);
  const laundryReturns = count(row.laundryReturns ?? row.laundry_returns);
  const retailOrders = count(row.retailOrders ?? row.retail_orders);
  if (laundryPickups == null || laundryReturns == null || retailOrders == null) {
    return { error: `order counts for ${row.zip} hour ${row.hour} must be whole numbers` };
  }
  const laundryBagsRaw = row.laundryBags ?? row.laundry_bags;
  const retailParcelsRaw = row.retailParcels ?? row.retail_parcels;
  const laundryOrders = laundryPickups + laundryReturns;
  let laundryBags: number | undefined;
  if (laundryBagsRaw != null) {
    const bags = count(laundryBagsRaw, 0);
    if (bags == null) return { error: `laundry bags for ${row.zip} hour ${row.hour} must be a whole number` };
    if (laundryOrders === 0 && bags > 0) return { error: `laundry bags for ${row.zip} hour ${row.hour} have no laundry orders` };
    if (laundryOrders > 0 && bags < laundryOrders) {
      return { error: `laundry bags for ${row.zip} hour ${row.hour} are fewer than the laundry orders` };
    }
    laundryBags = bags;
  }
  let retailParcels: number | undefined;
  if (retailParcelsRaw != null) {
    const parcels = count(retailParcelsRaw, 0);
    if (parcels == null) return { error: `retail parcels for ${row.zip} hour ${row.hour} must be a whole number` };
    if (retailOrders === 0 && parcels > 0) return { error: `retail parcels for ${row.zip} hour ${row.hour} have no retail orders` };
    if (retailOrders > 0 && parcels < retailOrders) {
      return { error: `retail parcels for ${row.zip} hour ${row.hour} are fewer than the retail orders` };
    }
    retailParcels = parcels;
  }
  return {
    zip: row.zip,
    hour: row.hour,
    laundryPickups,
    laundryReturns,
    retailOrders,
    ...(laundryBags != null ? { laundryBags } : {}),
    ...(retailParcels != null ? { retailParcels } : {}),
  };
}

export function normalizeVolume(rows: CapacityVolumeInput[]): CapacityVolumeRow[] | { error: string } {
  const out: CapacityVolumeRow[] = [];
  for (const row of rows) {
    const normalized = normalizeVolumeRow(row);
    if ("error" in normalized) return normalized;
    out.push(normalized);
  }
  return out;
}

export function windowContainingHour(hour: number, windows: StoredPickupWindow[]): StoredPickupWindow | null {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  const minute = hour * 60;
  return windows.find((window) => window.startMin <= minute && minute < window.endMin) ?? null;
}

function splitUnits(total: number | undefined, orderCount: number): number[] {
  if (orderCount === 0) return [];
  const units = total ?? orderCount;
  const base = Math.floor(units / orderCount);
  let remainder = units % orderCount;
  return Array.from({ length: orderCount }, () => {
    const extra = remainder > 0 ? 1 : 0;
    remainder -= extra;
    return base + extra;
  });
}

function jobCount(volume: CapacityVolumeRow[]): number {
  return volume.reduce((sum, row) => sum + row.laundryPickups + row.laundryReturns + row.retailOrders, 0);
}

function orderCountFromStops(stops: RoutingStop[]): number {
  const keys = new Set<string>();
  for (const stop of stops) {
    if (stop.kind === "laundry_pickup" || stop.kind === "laundry_return") {
      keys.add(`laundry:${stop.orderId ?? stop.id}:${stop.kind}`);
    } else {
      keys.add(`store:${stop.retailOrderId ?? stop.shopOrderId ?? stop.id}`);
    }
  }
  return keys.size;
}

/** Expand ZIP-hour volume onto fixture ZIP points. */
export function expandVolume(
  volume: CapacityVolumeRow[],
  windows: StoredPickupWindow[],
): RoutingStop[] {
  const stops: RoutingStop[] = [];
  const sorted = volume.slice().sort((a, b) => a.zip.localeCompare(b.zip) || a.hour - b.hour);
  for (const row of sorted) {
    const point = ZIP_POINTS[row.zip];
    if (!point) continue;
    const window = windowContainingHour(row.hour, windows);
    const laundryUnits = splitUnits(row.laundryBags, row.laundryPickups + row.laundryReturns);
    let laundryIndex = 0;
    for (let i = 0; i < row.laundryPickups; i++) {
      const id = `cap-pu-${row.zip}-${row.hour}-${i + 1}`;
      stops.push({
        id,
        kind: "laundry_pickup",
        lat: point.lat,
        lng: point.lng,
        units: laundryUnits[laundryIndex++] ?? 1,
        orderId: id,
        zip: row.zip,
        ...(window ? { windowStartMin: window.startMin, windowEndMin: window.endMin } : {}),
      });
    }
    for (let i = 0; i < row.laundryReturns; i++) {
      const id = `cap-ret-${row.zip}-${row.hour}-${i + 1}`;
      stops.push({
        id,
        kind: "laundry_return",
        lat: point.lat,
        lng: point.lng,
        units: laundryUnits[laundryIndex++] ?? 1,
        orderId: id,
        zip: row.zip,
      });
    }
    const parcels = splitUnits(row.retailParcels, row.retailOrders);
    for (let i = 0; i < row.retailOrders; i++) {
      const orderId = `cap-retail-${row.zip}-${row.hour}-${i + 1}`;
      stops.push({
        id: `cap-store-${row.zip}-${row.hour}-${i + 1}`,
        kind: "retail_store_pickup",
        lat: PILOT_STORE.lat,
        lng: PILOT_STORE.lng,
        units: parcels[i] ?? 1,
        retailOrderId: orderId,
        retailerId: "fixture-store",
        zip: row.zip,
      });
      stops.push({
        id: `cap-drop-${row.zip}-${row.hour}-${i + 1}`,
        kind: "retail_dropoff",
        lat: point.lat,
        lng: point.lng,
        units: parcels[i] ?? 1,
        retailOrderId: orderId,
        zip: row.zip,
      });
    }
  }
  return stops;
}

function pacificHour(iso: string): number | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)) {
    parts[part.type] = part.value;
  }
  const hour = Number(parts.hour) % 24;
  return Number.isFinite(hour) ? hour : null;
}

/** Aggregate hosted or expanded stops into ZIP-hour volume. Missing ZIP or hour stays out. */
export function volumeFromStops(
  stops: RoutingStop[],
  scheduledForByOrder: Map<string, string> = new Map(),
): CapacityVolumeRow[] {
  const rows = new Map<string, CapacityVolumeRow>();
  const seenRetail = new Set<string>();
  for (const stop of stops) {
    const zip = stop.zip && ZIP_POINTS[stop.zip] ? stop.zip : null;
    if (!zip) continue;
    let hour: number | null = null;
    if (stop.windowStartMin != null) hour = Math.floor(stop.windowStartMin / 60);
    else if (stop.orderId && scheduledForByOrder.has(stop.orderId)) {
      hour = pacificHour(scheduledForByOrder.get(stop.orderId)!);
    }
    if (hour == null) continue;
    const key = `${zip}:${hour}`;
    const row = rows.get(key) ?? {
      zip,
      hour,
      laundryPickups: 0,
      laundryReturns: 0,
      retailOrders: 0,
      laundryBags: 0,
      retailParcels: 0,
    };
    if (stop.kind === "laundry_pickup") {
      row.laundryPickups += 1;
      row.laundryBags = (row.laundryBags ?? 0) + stop.units;
    } else if (stop.kind === "laundry_return") {
      row.laundryReturns += 1;
      row.laundryBags = (row.laundryBags ?? 0) + stop.units;
    } else if (stop.kind === "retail_dropoff" || stop.kind === "retail_store_pickup") {
      const orderId = stop.retailOrderId ?? stop.shopOrderId ?? stop.id;
      if (!seenRetail.has(orderId)) {
        seenRetail.add(orderId);
        row.retailOrders += 1;
        row.retailParcels = (row.retailParcels ?? 0) + stop.units;
      }
    }
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => a.zip.localeCompare(b.zip) || a.hour - b.hour);
}

function emptyReport(
  serviceDate: string,
  source: CapacitySource,
  gap: string,
  volume: CapacityVolumeRow[] = [],
): CapacityReport {
  return {
    serviceDate,
    source,
    fixture: source === "fixture",
    placement: source === "hosted" ? "hosted_coords" : "fixture_zip",
    driversNeeded: null,
    hoursNeeded: null,
    scheduledHours: null,
    onTimePct: null,
    onTimeStops: 0,
    lateStops: 0,
    untimedStops: 0,
    orders: 0,
    stops: 0,
    intakeBags: DEFAULT_INTAKE_BAGS,
    intakeUsed: 0,
    held: [],
    feasible: false,
    matrixSource: "fallback",
    volume,
    gap,
  };
}

function fleet(count: number, vehicle: Vehicle): DispatchDriver[] {
  return Array.from({ length: count }, (_, index) => ({
    driverId: `cap-${String(index + 1).padStart(2, "0")}`,
    vehicle,
  }));
}

function scoreAssignments(
  assignments: { plan: ReturnType<typeof dispatchDay>["assignments"][number]["plan"]; stopIds: string[] }[],
  stops: RoutingStop[],
) {
  const byId = new Map(stops.map((stop) => [stop.id, stop]));
  return combineDayScores(assignments.map((row) => {
    const assigned = row.stopIds.flatMap((id) => {
      const stop = byId.get(id);
      return stop ? [stop] : [];
    });
    return scorePlan(row.plan, assigned);
  }));
}

function vehicleOf(vehicle?: Vehicle): Vehicle {
  return vehicle ?? {
    bags: DEFAULT_BAGS,
    parcels: DEFAULT_PARCELS,
    shiftStartMin: DEFAULT_SHIFT_START_MIN,
    shiftEndMin: SCHEDULED_SHIFT_END_MIN,
  };
}

/**
 * Size a service date from order volume or from already-built stops.
 * Drivers needed is the smallest feasible fleet. Hours needed is the sum of
 * those route durations. On-time rate uses the same rule as replay.
 * Does not write assignments and does not create offers.
 */
export function simulateCapacity(input: CapacityInput): CapacityReport {
  const source = input.source ?? (input.stops && input.stops.length > 0 ? "hosted" : input.volume ? "supplied" : "fixture");
  const vehicle = vehicleOf(input.vehicle);
  const intakeBags = input.intakeBags ?? DEFAULT_INTAKE_BAGS;
  const windows = input.windows ?? STORED_PICKUP_WINDOWS;
  const depot = input.depot ?? PILOT_DEPOT;

  let volume: CapacityVolumeRow[] = [];
  let stops: RoutingStop[] = [];
  const placement = source === "hosted" && input.stops && input.stops.length > 0 ? "hosted_coords" : "fixture_zip";

  if (input.volume) {
    const normalized = normalizeVolume(input.volume);
    if ("error" in normalized) return emptyReport(input.serviceDate, source, normalized.error);
    volume = normalized;
  }

  if (input.stops && input.stops.length > 0) {
    stops = input.stops.filter((stop) => Number.isFinite(stop.lat) && Number.isFinite(stop.lng));
    if (volume.length === 0) volume = volumeFromStops(stops);
  } else if (volume.length > 0) {
    stops = expandVolume(volume, windows);
  }

  const orders = volume.length > 0 ? jobCount(volume) : orderCountFromStops(stops);
  if (stops.length === 0) {
    return {
      ...emptyReport(
        input.serviceDate,
        source,
        source === "hosted" ? "No hosted orders for this service date." : "No order volume to simulate.",
        volume,
      ),
      intakeBags,
    };
  }

  if (!isDrivingDay(input.serviceDate)) {
    return {
      ...emptyReport(input.serviceDate, source, "closed date", volume),
      orders,
      stops: stops.length,
      intakeBags,
      untimedStops: stops.filter((stop) => !stopHasWindow(stop)).length,
    };
  }

  const pickupBags = stops
    .filter((stop) => stop.kind === "laundry_pickup")
    .reduce((sum, stop) => sum + stop.units, 0);
  if (pickupBags > intakeBags) {
    return {
      ...emptyReport(input.serviceDate, source, "WashHQ intake", volume),
      orders,
      stops: stops.length,
      intakeBags,
      intakeUsed: pickupBags,
      untimedStops: stops.filter((stop) => !stopHasWindow(stop)).length,
    };
  }

  const jobs = Math.max(1, orders);
  const maxDrivers = Math.max(1, Math.min(input.maxDrivers ?? jobs, jobs));
  let best: CapacityReport | null = null;

  for (let drivers = 1; drivers <= maxDrivers; drivers++) {
    const dispatched = dispatchDay({
      serviceDate: input.serviceDate,
      depot,
      stops,
      drivers: fleet(drivers, vehicle),
      intakeBags,
    });
    const score = dispatched.assignments.length > 0
      ? scoreAssignments(dispatched.assignments, stops)
      : null;
    const hoursNeeded = score ? score.hours : null;
    const scheduledHours = Number((drivers * (vehicle.shiftEndMin - vehicle.shiftStartMin) / 60).toFixed(3));
    const report: CapacityReport = {
      serviceDate: input.serviceDate,
      source,
      fixture: source === "fixture",
      placement,
      driversNeeded: dispatched.feasible ? drivers : null,
      hoursNeeded: dispatched.feasible ? hoursNeeded : null,
      scheduledHours: dispatched.feasible ? scheduledHours : null,
      onTimePct: score?.onTimePct ?? null,
      onTimeStops: score?.onTimeStops ?? 0,
      lateStops: score?.lateStops ?? 0,
      untimedStops: score?.untimedStops ?? stops.filter((stop) => !stopHasWindow(stop)).length,
      orders,
      stops: stops.length,
      intakeBags,
      intakeUsed: dispatched.intakeUsed,
      held: dispatched.held,
      feasible: dispatched.feasible,
      matrixSource: "fallback",
      volume,
      gap: dispatched.feasible ? null : "not feasible",
    };
    best = report;
    if (!dispatched.feasible) continue;
    if (input.minOnTimePct == null) return report;
    if (score?.onTimePct != null && score.onTimePct >= input.minOnTimePct) return report;
  }

  if (best?.feasible && input.minOnTimePct != null) {
    return {
      ...best,
      driversNeeded: null,
      hoursNeeded: null,
      scheduledHours: null,
      gap: best.onTimePct == null
        ? "no timed stops to measure the on-time target"
        : "on-time target not met",
    };
  }
  return {
    ...(best ?? emptyReport(input.serviceDate, source, "not feasible", volume)),
    driversNeeded: null,
    hoursNeeded: null,
    scheduledHours: null,
    gap: best?.held.length ? best.held[0]!.reason : "not feasible within the driver search",
    feasible: false,
  };
}

export function simulateOcPilotVolume(minOnTimePct?: number | null): CapacityReport {
  return simulateCapacity({
    serviceDate: OC_PILOT_VOLUME_DATE,
    volume: ocPilotVolume(),
    windows: STORED_PICKUP_WINDOWS,
    vehicle: PILOT_VEHICLE,
    source: "fixture",
    minOnTimePct,
  });
}

export function capacityMode(body: {
  fixture?: string;
  service_date?: string;
  volume?: unknown[] | null;
}): CapacityMode {
  const volume = body.volume ?? [];
  if (volume.length > 0) {
    if (!body.service_date) return { mode: "error", error: "service_date required" };
    return { mode: "supplied", serviceDate: body.service_date };
  }
  if (body.service_date) return { mode: "hosted", serviceDate: body.service_date };
  if (!body.fixture || body.fixture === "oc-pilot-volume") return { mode: "fixture" };
  return { mode: "error", error: "unknown fixture" };
}

export type { CapacityVolumeRow };
