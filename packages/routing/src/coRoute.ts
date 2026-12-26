import { isClosedDate, weekdayUtc } from "./calendar.ts";
import {
  CO_ROUTE_EVENING_CUTOFF_MIN,
  CO_ROUTE_PACK_LEAD_MINUTES,
  DRIVER_CENTS_PER_MILE,
  DRIVER_CENTS_PER_MINUTE,
  DRIVER_TRIP_BASE_CENTS,
  DRIVER_TRIP_MIN_CENTS,
} from "./constants.ts";
import { storeOrderKey } from "./constraints.ts";
import { coRouteDay, CO_ROUTE_DEPOT, CO_ROUTE_VEHICLE } from "./fixtures/coRouteDay.ts";
import { metersToMiles } from "./metrics.ts";
import { optimizeRoute } from "./optimize.ts";
import { applyInCarCeilings, withPhysicalVehicle } from "./physical.ts";
import { splitMultiStoreCarts } from "./splitOrder.ts";
import { applyStorePrepWindows } from "./storePrep.ts";
import type { OptimizeInput, RoutePlan, RoutingStop, TravelMatrix, Vehicle } from "./types.ts";

const PACIFIC = "America/Los_Angeles";
const LAUNDRY = new Set(["laundry_pickup", "laundry_return"]);
const RETAIL = new Set(["retail_store_pickup", "retail_dropoff"]);

export interface StoreHoursDay {
  weekday: number;
  opens: string;
  closes: string;
}

export interface StoreSchedule {
  storeId: string;
  hours: StoreHoursDay[];
  closedDays?: string[];
  /** Prep minutes after confirm. Used only when store-prep routing is on. */
  prepMinutes?: number;
}

export interface CoRouteSettings {
  enabled: boolean;
  packLeadMinutes: number;
  eveningCutoffMin: number;
}

export interface CoRouteHeld {
  stopId: string;
  reason: string;
}

export interface CoRouteInput {
  enabled?: boolean;
  depot: OptimizeInput["depot"];
  stops: RoutingStop[];
  vehicle: Vehicle;
  serviceDate: string;
  stores?: StoreSchedule[];
  settings?: Partial<CoRouteSettings> | null;
  matrix?: TravelMatrix;
  etaModel?: OptimizeInput["etaModel"];
  /**
   * Optional Routing 3.0 capacity upgrades. All default off so existing
   * co-route plans stay unchanged unless a caller turns a flag on.
   */
  capacity?: {
    physical?: boolean;
    storePrep?: boolean;
    perishable?: boolean;
    splitOrder?: boolean;
  } | null;
}

export interface CoRouteResult {
  enabled: boolean;
  reason: string;
  plan: RoutePlan | null;
  held: CoRouteHeld[];
  offers_created: false;
  persisted: false;
}

export interface CoRouteScore {
  distanceMeters: number;
  miles: number;
  minutes: number;
  costCents: number;
  stops: number;
  feasible: boolean;
  hubRuns: number;
}

export interface CoRouteBenchmark {
  serviceDate: string;
  fixture: true;
  matrixSource: "mapbox" | "fallback";
  combined: CoRouteScore;
  laundryOnly: CoRouteScore;
  retailOnly: CoRouteScore;
  /** laundry-only miles + retail-only miles - combined miles. */
  milesSaved: number;
  minutesSaved: number;
  separateCostCents: number;
  combinedCostCents: number;
  costSavedCents: number;
  storeHoursHonored: boolean;
  packReadyHonored: boolean;
  eveningCutoffHonored: boolean;
  hubRuns: number;
  plan: RoutePlan;
}

const DEFAULT_SETTINGS: CoRouteSettings = {
  enabled: false,
  packLeadMinutes: CO_ROUTE_PACK_LEAD_MINUTES,
  eveningCutoffMin: CO_ROUTE_EVENING_CUTOFF_MIN,
};

/** "09:00" or "09:00:00" to minutes from midnight. Null when the clock is unreadable. */
export function clockToMinutes(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

function pacificParts(iso: string): { date: string; minutes: number } | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: PACIFIC,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)) {
    parts[part.type] = part.value;
  }
  const year = parts.year;
  const month = parts.month;
  const day = parts.day;
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  if (!year || !month || !day || !Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return { date: `${year}-${month}-${day}`, minutes: hour * 60 + minute };
}

export function coRouteSettingsFrom(value: unknown): CoRouteSettings {
  if (!value || typeof value !== "object") return { ...DEFAULT_SETTINGS };
  const row = value as { enabled?: unknown; pack_lead_minutes?: unknown; evening_cutoff?: unknown };
  const lead = typeof row.pack_lead_minutes === "number" && Number.isFinite(row.pack_lead_minutes)
    ? Math.max(0, Math.round(row.pack_lead_minutes))
    : DEFAULT_SETTINGS.packLeadMinutes;
  const cutoff = clockToMinutes(row.evening_cutoff) ?? DEFAULT_SETTINGS.eveningCutoffMin;
  return {
    enabled: row.enabled === true,
    packLeadMinutes: lead,
    eveningCutoffMin: cutoff,
  };
}

export function coRouteEnabled(value: unknown): boolean {
  return coRouteSettingsFrom(value).enabled;
}

function tighterStart(current: number | null | undefined, next: number | null): number | null {
  if (next == null) return current ?? null;
  if (current == null) return next;
  return Math.max(current, next);
}

function tighterEnd(current: number | null | undefined, next: number | null): number | null {
  if (next == null) return current ?? null;
  if (current == null) return next;
  return Math.min(current, next);
}

function scheduleFor(stop: RoutingStop, stores: Map<string, StoreSchedule>): StoreSchedule | undefined {
  if (stop.storeId) return stores.get(stop.storeId);
  return undefined;
}

function dayHours(
  schedule: StoreSchedule | undefined,
  serviceDate: string,
): { openMin: number; closeMin: number } | "closed" | null {
  if (!schedule) return null;
  if (schedule.closedDays?.includes(serviceDate)) return "closed";
  const weekday = weekdayUtc(serviceDate);
  const row = schedule.hours.find((hours) => hours.weekday === weekday);
  if (!row) return "closed";
  const openMin = clockToMinutes(row.opens);
  const closeMin = clockToMinutes(row.closes);
  if (openMin == null || closeMin == null || closeMin <= openMin) return "closed";
  return { openMin, closeMin };
}

function packReadyMinutes(
  stop: RoutingStop,
  serviceDate: string,
  lead: number,
): number | null {
  if (stop.packReadyMin != null && Number.isFinite(stop.packReadyMin)) return stop.packReadyMin;
  if (!stop.confirmedAt) return null;
  const parts = pacificParts(stop.confirmedAt);
  if (!parts) return null;
  if (parts.date < serviceDate) return null;
  if (parts.date > serviceDate) return 24 * 60;
  return parts.minutes + lead;
}

function holdReasonForPickup(
  stop: RoutingStop,
  input: {
    serviceDate: string;
    settings: CoRouteSettings;
    stores: Map<string, StoreSchedule>;
  },
): { held: string } | { start: number | null; end: number | null; openMin: number | null; closeMin: number | null; packReadyMin: number | null } {
  if (stop.storeClosed) return { held: "store closed" };
  const hours = dayHours(scheduleFor(stop, input.stores), input.serviceDate);
  if (hours === "closed") return { held: "store closed" };
  const openMin = hours?.openMin ?? stop.storeOpenMin ?? null;
  const closeMin = hours?.closeMin ?? stop.storeCloseMin ?? null;
  const packReadyMin = packReadyMinutes(stop, input.serviceDate, input.settings.packLeadMinutes);
  const start = tighterStart(tighterStart(stop.windowStartMin, openMin), packReadyMin);
  const end = tighterEnd(tighterEnd(stop.windowEndMin, closeMin), input.settings.eveningCutoffMin);
  if (start != null && end != null && start >= end) {
    if (packReadyMin != null && packReadyMin >= input.settings.eveningCutoffMin) {
      return { held: "pack-ready after evening cutoff" };
    }
    return { held: "store hours leave no pickup window" };
  }
  return { start, end, openMin, closeMin, packReadyMin };
}

/**
 * Tighten retail store pickups to store hours, pack-ready lead time, and the evening cutoff.
 * A pickup that cannot be served the same day is held, and so is the rest of that store order.
 * Laundry stops are unchanged. Hours that were not loaded are not invented.
 */
export function applyCoRouteWindows(
  stops: RoutingStop[],
  input: {
    serviceDate: string;
    settings?: Partial<CoRouteSettings> | null;
    stores?: StoreSchedule[];
  },
): { stops: RoutingStop[]; held: CoRouteHeld[] } {
  const settings: CoRouteSettings = {
    enabled: true,
    packLeadMinutes: input.settings?.packLeadMinutes ?? DEFAULT_SETTINGS.packLeadMinutes,
    eveningCutoffMin: input.settings?.eveningCutoffMin ?? DEFAULT_SETTINGS.eveningCutoffMin,
  };
  const stores = new Map((input.stores ?? []).map((row) => [row.storeId, row]));
  const heldKeys = new Map<string, string>();
  const heldStops = new Map<string, string>();
  const next = stops.map((stop) => {
    if (stop.kind !== "retail_store_pickup") return stop;
    const decided = holdReasonForPickup(stop, { serviceDate: input.serviceDate, settings, stores });
    if ("held" in decided) {
      const key = storeOrderKey(stop);
      if (key) heldKeys.set(key, decided.held);
      else heldStops.set(stop.id, decided.held);
      return stop;
    }
    return {
      ...stop,
      windowStartMin: decided.start,
      windowEndMin: decided.end,
      storeOpenMin: decided.openMin,
      storeCloseMin: decided.closeMin,
      packReadyMin: decided.packReadyMin,
    };
  });
  const kept: RoutingStop[] = [];
  const held: CoRouteHeld[] = [];
  for (const stop of next) {
    const key = storeOrderKey(stop);
    const reason = (key && heldKeys.get(key)) || heldStops.get(stop.id);
    if (reason && RETAIL.has(stop.kind)) {
      held.push({ stopId: stop.id, reason });
      continue;
    }
    kept.push(stop);
  }
  return { stops: kept, held };
}

function storeHoursViolations(plan: RoutePlan, stops: RoutingStop[]): string[] {
  const byId = new Map(stops.map((stop) => [stop.id, stop]));
  const violations: string[] = [];
  for (const planned of plan.sequence) {
    if (planned.kind !== "retail_store_pickup") continue;
    const stop = byId.get(planned.id);
    if (!stop) continue;
    const serviceStart = planned.etaMin + planned.waitMin;
    if (stop.windowStartMin != null && serviceStart + 1e-6 < stop.windowStartMin) {
      violations.push(`store pickup ${stop.id} before pack-ready or open`);
    }
    if (stop.windowEndMin != null && serviceStart - 1e-6 > stop.windowEndMin) {
      violations.push(`store pickup ${stop.id} after store close or evening cutoff`);
    }
  }
  return violations;
}

function withStoreChecks(plan: RoutePlan, stops: RoutingStop[]): RoutePlan {
  const extra = storeHoursViolations(plan, stops);
  if (extra.length === 0) return plan;
  return {
    ...plan,
    feasible: false,
    violations: [...plan.violations, ...extra],
  };
}

function hubRuns(plan: RoutePlan): number {
  return plan.sequence.filter((stop) => stop.kind === "depot_unload").length;
}

/**
 * Plan one driver-day that batches same-day retail store pickups with laundry
 * pickups, returns, and WashHQ hub runs. Off unless `enabled` is true.
 */
export function planCoRoute(input: CoRouteInput): CoRouteResult {
  const settings: CoRouteSettings = {
    enabled: input.enabled ?? input.settings?.enabled ?? false,
    packLeadMinutes: input.settings?.packLeadMinutes ?? DEFAULT_SETTINGS.packLeadMinutes,
    eveningCutoffMin: input.settings?.eveningCutoffMin ?? DEFAULT_SETTINGS.eveningCutoffMin,
  };
  const enabled = settings.enabled;
  if (!enabled) {
    return {
      enabled: false,
      reason: "routing_coroute is off",
      plan: null,
      held: [],
      offers_created: false,
      persisted: false,
    };
  }
  if (isClosedDate(input.serviceDate)) {
    return {
      enabled: true,
      reason: "closed date",
      plan: null,
      held: [],
      offers_created: false,
      persisted: false,
    };
  }
  const capacity = input.capacity ?? null;
  const prepared = capacity?.storePrep
    ? applyStorePrepWindows(input.stops, {
      serviceDate: input.serviceDate,
      stores: input.stores,
      defaultPrepMinutes: settings.packLeadMinutes,
      eveningCutoffMin: settings.eveningCutoffMin,
    })
    : applyCoRouteWindows(input.stops, {
      serviceDate: input.serviceDate,
      settings,
      stores: input.stores,
    });
  let stops = prepared.stops;
  const held = prepared.held.slice();
  if (capacity?.splitOrder) {
    const split = splitMultiStoreCarts(stops, { eveningCutoffMin: settings.eveningCutoffMin });
    stops = split.stops;
    held.push(...split.held);
  }
  if (capacity?.perishable) stops = applyInCarCeilings(stops, true);
  const vehicle = withPhysicalVehicle(input.vehicle, capacity?.physical === true);
  if (stops.length === 0) {
    return {
      enabled: true,
      reason: held.length > 0 ? "every store order is held" : "no stops",
      plan: null,
      held,
      offers_created: false,
      persisted: false,
    };
  }
  const plan = withStoreChecks(optimizeRoute({
    depot: input.depot,
    stops,
    vehicle,
    serviceDate: input.serviceDate,
    matrix: input.matrix,
    etaModel: input.etaModel,
  }), stops);
  return {
    enabled: true,
    reason: plan.feasible ? "co-routed" : "co-routed with violations",
    plan,
    held,
    offers_created: false,
    persisted: false,
  };
}

export function driverTripCostCents(miles: number, minutes: number): number {
  const raw = DRIVER_TRIP_BASE_CENTS
    + Math.round(miles * DRIVER_CENTS_PER_MILE)
    + Math.round(minutes * DRIVER_CENTS_PER_MINUTE);
  return Math.max(DRIVER_TRIP_MIN_CENTS, raw);
}

function scorePlan(plan: RoutePlan): CoRouteScore {
  const miles = Number(metersToMiles(plan.distanceMeters).toFixed(2));
  const minutes = Number((plan.durationSeconds / 60).toFixed(2));
  return {
    distanceMeters: Math.round(plan.distanceMeters),
    miles,
    minutes,
    costCents: driverTripCostCents(miles, minutes),
    stops: plan.sequence.filter((stop) => stop.kind !== "depot_unload").length,
    feasible: plan.feasible,
    hubRuns: hubRuns(plan),
  };
}

function subsetPlan(
  stops: RoutingStop[],
  input: {
    depot: OptimizeInput["depot"];
    vehicle: Vehicle;
    serviceDate: string;
    matrix?: TravelMatrix;
    etaModel?: OptimizeInput["etaModel"];
  },
): RoutePlan | null {
  if (stops.length === 0) return null;
  return withStoreChecks(optimizeRoute({
    depot: input.depot,
    stops,
    vehicle: input.vehicle,
    serviceDate: input.serviceDate,
    matrix: input.matrix,
    etaModel: input.etaModel,
  }), stops);
}

function honored(
  plan: RoutePlan,
  stops: RoutingStop[],
  check: (stop: RoutingStop, serviceStart: number) => boolean,
): boolean {
  const byId = new Map(stops.map((stop) => [stop.id, stop]));
  for (const planned of plan.sequence) {
    if (planned.kind !== "retail_store_pickup") continue;
    const stop = byId.get(planned.id);
    if (!stop) return false;
    if (!check(stop, planned.etaMin + planned.waitMin)) return false;
  }
  return true;
}

/**
 * Combined co-route versus a laundry-only trip and a store-only trip.
 * Both sides honor store hours, pack-ready lead times, and the evening cutoff.
 * Fixture numbers only. Does not persist and does not turn the live switch on.
 */
export function coRouteBenchmark(input?: {
  serviceDate?: string;
  stops?: RoutingStop[];
  stores?: StoreSchedule[];
  depot?: OptimizeInput["depot"];
  vehicle?: Vehicle;
  matrix?: TravelMatrix;
  settings?: Partial<CoRouteSettings> | null;
}): CoRouteBenchmark {
  const day = coRouteDay();
  const serviceDate = input?.serviceDate ?? day.serviceDate;
  const stores = input?.stores ?? day.stores;
  const depot = input?.depot ?? CO_ROUTE_DEPOT;
  const vehicle = input?.vehicle ?? { ...CO_ROUTE_VEHICLE, bags: 12 };
  const settings: CoRouteSettings = {
    enabled: true,
    packLeadMinutes: input?.settings?.packLeadMinutes ?? DEFAULT_SETTINGS.packLeadMinutes,
    eveningCutoffMin: input?.settings?.eveningCutoffMin ?? DEFAULT_SETTINGS.eveningCutoffMin,
  };
  const prepared = applyCoRouteWindows(input?.stops ?? day.stops, { serviceDate, settings, stores });
  const shared = { depot, vehicle, serviceDate, matrix: input?.matrix };
  const combinedPlan = subsetPlan(prepared.stops, shared);
  if (!combinedPlan) {
    throw new Error("co-route benchmark needs stops");
  }
  const laundryStops = prepared.stops.filter((stop) => LAUNDRY.has(stop.kind));
  const retailStops = prepared.stops.filter((stop) => RETAIL.has(stop.kind));
  const laundryPlan = subsetPlan(laundryStops, shared);
  const retailPlan = subsetPlan(retailStops, shared);
  const combined = scorePlan(combinedPlan);
  const laundryOnly = laundryPlan ? scorePlan(laundryPlan) : {
    distanceMeters: 0, miles: 0, minutes: 0, costCents: 0, stops: 0, feasible: true, hubRuns: 0,
  };
  const retailOnly = retailPlan ? scorePlan(retailPlan) : {
    distanceMeters: 0, miles: 0, minutes: 0, costCents: 0, stops: 0, feasible: true, hubRuns: 0,
  };
  const separateMiles = laundryOnly.miles + retailOnly.miles;
  const separateMinutes = laundryOnly.minutes + retailOnly.minutes;
  const separateCostCents = laundryOnly.costCents + retailOnly.costCents;
  return {
    serviceDate,
    fixture: true,
    matrixSource: combinedPlan.matrixSource,
    combined,
    laundryOnly,
    retailOnly,
    milesSaved: Number((separateMiles - combined.miles).toFixed(2)),
    minutesSaved: Number((separateMinutes - combined.minutes).toFixed(2)),
    separateCostCents,
    combinedCostCents: combined.costCents,
    costSavedCents: separateCostCents - combined.costCents,
    storeHoursHonored: honored(combinedPlan, prepared.stops, (stop, start) => {
      if (stop.storeOpenMin != null && start + 1e-6 < stop.storeOpenMin) return false;
      if (stop.storeCloseMin != null && start - 1e-6 > stop.storeCloseMin) return false;
      return true;
    }),
    packReadyHonored: honored(combinedPlan, prepared.stops, (stop, start) => (
      stop.packReadyMin == null || start + 1e-6 >= stop.packReadyMin
    )),
    eveningCutoffHonored: honored(combinedPlan, prepared.stops, (stop, start) => (
      stop.windowEndMin == null || start - 1e-6 <= stop.windowEndMin
    )),
    hubRuns: combined.hubRuns,
    plan: combinedPlan,
  };
}
