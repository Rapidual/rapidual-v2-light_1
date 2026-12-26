import { isClosedDate } from "./calendar.ts";
import {
  CO_ROUTE_EVENING_CUTOFF_MIN,
  CO_ROUTE_PACK_LEAD_MINUTES,
  ROUTING_CAPACITY_DEFAULT_ENABLED,
} from "./constants.ts";
import { applyCoRouteWindows, type CoRouteHeld, type StoreSchedule } from "./coRoute.ts";
import { lastWindowStops, matchHeadHomeStops, type HeadHomeDriver, type HeadHomeResult } from "./headHome.ts";
import { positionIdleDrivers, type IdleDriver, type IdlePositionReport, type ZipDemand } from "./idlePosition.ts";
import { metersToMiles } from "./metrics.ts";
import { optimizeRoute } from "./optimize.ts";
import { applyInCarCeilings, withPhysicalVehicle } from "./physical.ts";
import { splitMultiStoreCarts, type SplitDecision } from "./splitOrder.ts";
import { applyStorePrepWindows } from "./storePrep.ts";
import type { OptimizeInput, RoutePlan, RoutingStop, TravelMatrix, Vehicle } from "./types.ts";
import { coRouteDay, CO_ROUTE_DEPOT, CO_ROUTE_VEHICLE } from "./fixtures/coRouteDay.ts";
import {
  CAPACITY_DAY_DEPOT,
  CAPACITY_DAY_DRIVERS,
  CAPACITY_DAY_VEHICLE,
  capacityDay,
  idleDemandFixture,
  idleDriversFixture,
} from "./fixtures/capacityDay.ts";

export interface CapacityRouteSettings {
  enabled: boolean;
  physical: boolean;
  storePrep: boolean;
  perishable: boolean;
  splitOrder: boolean;
  headHome: boolean;
  idlePosition: boolean;
}

export interface CapacityRouteInput {
  enabled?: boolean;
  depot: OptimizeInput["depot"];
  stops: RoutingStop[];
  vehicle: Vehicle;
  serviceDate: string;
  stores?: StoreSchedule[];
  settings?: Partial<CapacityRouteSettings> | null;
  matrix?: TravelMatrix;
  etaModel?: OptimizeInput["etaModel"];
  nowMin?: number;
  drivers?: HeadHomeDriver[];
  idleDrivers?: IdleDriver[];
  demand?: ZipDemand[];
}

export interface CapacityRouteResult {
  enabled: boolean;
  reason: string;
  plan: RoutePlan | null;
  held: CoRouteHeld[];
  splits: SplitDecision[];
  headHome: HeadHomeResult | null;
  idle: IdlePositionReport | null;
  offers_created: false;
  persisted: false;
}

export interface CapacityRouteBenchmark {
  serviceDate: string;
  fixture: true;
  matrixSource: "mapbox" | "fallback";
  combinedMiles: number;
  feasible: boolean;
  peakBags: number;
  peakParcels: number;
  physicalHonored: boolean;
  storePrepHonored: boolean;
  perishableHonored: boolean;
  splitSavedSameDay: boolean;
  splits: SplitDecision[];
  held: CoRouteHeld[];
  headHomeMatches: number;
  idleMilesSaved: number;
  idlePositionedDeadheadMiles: number;
  idleStayDeadheadMiles: number;
  zipCount: number;
  plan: RoutePlan;
}

const DEFAULT_SETTINGS: CapacityRouteSettings = {
  enabled: ROUTING_CAPACITY_DEFAULT_ENABLED,
  physical: false,
  storePrep: false,
  perishable: false,
  splitOrder: false,
  headHome: false,
  idlePosition: false,
};

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function capacityRouteSettingsFrom(value: unknown): CapacityRouteSettings {
  if (!value || typeof value !== "object") return { ...DEFAULT_SETTINGS };
  const row = value as Record<string, unknown>;
  const enabled = row.enabled === true;
  const master = enabled;
  return {
    enabled,
    physical: master && flag(row.physical, true),
    storePrep: master && flag(row.store_prep ?? row.storePrep, true),
    perishable: master && flag(row.perishable, true),
    splitOrder: master && flag(row.split_order ?? row.splitOrder, true),
    headHome: master && flag(row.head_home ?? row.headHome, true),
    idlePosition: master && flag(row.idle_position ?? row.idlePosition, true),
  };
}

export function capacityRouteEnabled(value: unknown): boolean {
  return capacityRouteSettingsFrom(value).enabled;
}

function resolveSettings(input: {
  enabled?: boolean;
  settings?: Partial<CapacityRouteSettings> | null;
}): CapacityRouteSettings {
  if (input.settings) {
    return {
      enabled: input.enabled ?? input.settings.enabled ?? false,
      physical: input.settings.physical ?? false,
      storePrep: input.settings.storePrep ?? false,
      perishable: input.settings.perishable ?? false,
      splitOrder: input.settings.splitOrder ?? false,
      headHome: input.settings.headHome ?? false,
      idlePosition: input.settings.idlePosition ?? false,
    };
  }
  if (input.enabled) {
    return {
      enabled: true,
      physical: true,
      storePrep: true,
      perishable: true,
      splitOrder: true,
      headHome: true,
      idlePosition: true,
    };
  }
  return { ...DEFAULT_SETTINGS };
}

function physicalHonored(plan: RoutePlan, vehicle: Vehicle, stops: RoutingStop[]): boolean {
  if (vehicle.volumeLiters == null && vehicle.weightKg == null) return true;
  return !plan.violations.some((row) => row.includes("volume") || row.includes("weight") || row.includes("time in car"));
}

function storePrepHonored(plan: RoutePlan, stops: RoutingStop[]): boolean {
  const byId = new Map(stops.map((stop) => [stop.id, stop]));
  for (const planned of plan.sequence) {
    if (planned.kind !== "retail_store_pickup") continue;
    const stop = byId.get(planned.id);
    if (!stop) return false;
    const start = planned.etaMin + planned.waitMin;
    if (stop.packReadyMin != null && start + 1e-6 < stop.packReadyMin) return false;
    if (stop.windowStartMin != null && start + 1e-6 < stop.windowStartMin) return false;
  }
  return true;
}

function perishableHonored(plan: RoutePlan, stops: RoutingStop[]): boolean {
  return !plan.violations.some((row) => row.includes("time in car"));
}

/**
 * Plan one driver-day with trunk volume/weight, store prep, perishable ceilings,
 * split carts, head-home matching, and idle positioning. Off unless enabled.
 */
export function planCapacityRoute(input: CapacityRouteInput): CapacityRouteResult {
  const settings = resolveSettings(input);
  if (!settings.enabled) {
    return {
      enabled: false,
      reason: "routing_capacity is off",
      plan: null,
      held: [],
      splits: [],
      headHome: null,
      idle: null,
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
      splits: [],
      headHome: null,
      idle: null,
      offers_created: false,
      persisted: false,
    };
  }

  let stops = input.stops.slice();
  const held: CoRouteHeld[] = [];
  if (settings.storePrep) {
    const prepared = applyStorePrepWindows(stops, {
      serviceDate: input.serviceDate,
      stores: input.stores,
      defaultPrepMinutes: CO_ROUTE_PACK_LEAD_MINUTES,
      eveningCutoffMin: CO_ROUTE_EVENING_CUTOFF_MIN,
    });
    stops = prepared.stops;
    held.push(...prepared.held);
  } else if (input.stores && input.stores.length > 0) {
    const co = applyCoRouteWindows(stops, {
      serviceDate: input.serviceDate,
      settings: { packLeadMinutes: CO_ROUTE_PACK_LEAD_MINUTES, eveningCutoffMin: CO_ROUTE_EVENING_CUTOFF_MIN },
      stores: input.stores,
    });
    stops = co.stops;
    held.push(...co.held);
  }
  let splits: SplitDecision[] = [];
  if (settings.splitOrder) {
    const split = splitMultiStoreCarts(stops, { eveningCutoffMin: CO_ROUTE_EVENING_CUTOFF_MIN });
    stops = split.stops;
    held.push(...split.held);
    splits = split.splits;
  }
  if (settings.perishable) stops = applyInCarCeilings(stops, true);

  const vehicle = withPhysicalVehicle(input.vehicle, settings.physical);
  const idle = settings.idlePosition
    ? positionIdleDrivers({
      drivers: input.idleDrivers ?? [],
      demand: input.demand ?? [],
    })
    : null;

  if (stops.length === 0) {
    return {
      enabled: true,
      reason: held.length > 0 ? "every store order is held" : "no stops",
      plan: null,
      held,
      splits,
      headHome: null,
      idle,
      offers_created: false,
      persisted: false,
    };
  }

  const plan = optimizeRoute({
    depot: input.depot,
    stops,
    vehicle,
    serviceDate: input.serviceDate,
    matrix: input.matrix,
    etaModel: input.etaModel,
  });

  let headHome: HeadHomeResult | null = null;
  if (settings.headHome) {
    const nowMin = input.nowMin ?? Math.max(vehicle.shiftStartMin, vehicle.shiftEndMin - 30);
    const remaining = lastWindowStops(stops, vehicle.shiftEndMin);
    const drivers = input.drivers ?? [{
      driverId: "capacity-driver",
      vehicle,
      origin: input.depot,
      home: vehicle.home,
    }];
    headHome = matchHeadHomeStops({ nowMin, drivers, stops: remaining });
  }

  return {
    enabled: true,
    reason: plan.feasible ? "capacity-routed" : "capacity-routed with violations",
    plan,
    held,
    splits,
    headHome,
    idle,
    offers_created: false,
    persisted: false,
  };
}

export function capacityRouteBenchmark(): CapacityRouteBenchmark {
  const day = capacityDay();
  const result = planCapacityRoute({
    enabled: true,
    depot: CAPACITY_DAY_DEPOT,
    stops: day.stops,
    vehicle: { ...CAPACITY_DAY_VEHICLE, home: CAPACITY_DAY_DRIVERS[0]?.home },
    serviceDate: day.serviceDate,
    stores: day.stores,
    nowMin: CAPACITY_DAY_VEHICLE.shiftEndMin - 20,
    drivers: CAPACITY_DAY_DRIVERS,
    idleDrivers: idleDriversFixture(),
    demand: idleDemandFixture(),
  });
  if (!result.plan) throw new Error("capacity benchmark needs a plan");
  const idle = result.idle ?? positionIdleDrivers({ drivers: idleDriversFixture(), demand: idleDemandFixture() });
  const split = result.splits.find((row) => row.split);
  return {
    serviceDate: day.serviceDate,
    fixture: true,
    matrixSource: result.plan.matrixSource,
    combinedMiles: Number(metersToMiles(result.plan.distanceMeters).toFixed(2)),
    feasible: result.plan.feasible,
    peakBags: result.plan.peakBags,
    peakParcels: result.plan.peakParcels,
    physicalHonored: physicalHonored(result.plan, withPhysicalVehicle(CAPACITY_DAY_VEHICLE, true), day.stops),
    storePrepHonored: storePrepHonored(result.plan, day.stops) || storePrepHonored(result.plan, result.plan.sequence.flatMap((row) => {
      const found = day.stops.find((stop) => stop.id === row.id);
      return found ? [found] : [];
    })),
    perishableHonored: perishableHonored(result.plan, day.stops),
    splitSavedSameDay: Boolean(split && split.readyStoreIds.length > 0),
    splits: result.splits,
    held: result.held,
    headHomeMatches: result.headHome?.matches.length ?? 0,
    idleMilesSaved: idle.milesSaved,
    idlePositionedDeadheadMiles: idle.positionedDeadheadMiles,
    idleStayDeadheadMiles: idle.stayDeadheadMiles,
    zipCount: idle.zipCount,
    plan: result.plan,
  };
}

/** Existing co-route fixture day, used to prove capacity flags off leave that plan alone. */
export function coRouteDayUnchangedMiles(): number {
  const day = coRouteDay();
  const plan = optimizeRoute({
    depot: CO_ROUTE_DEPOT,
    stops: day.stops,
    vehicle: { ...CO_ROUTE_VEHICLE, bags: 12 },
    serviceDate: day.serviceDate,
  });
  return Number(metersToMiles(plan.distanceMeters).toFixed(2));
}
