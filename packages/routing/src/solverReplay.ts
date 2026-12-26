/**
 * Shadow-mode solver replay. Plans candidate configs on OC demand days and
 * diffs KPIs. Writes nothing. Creates no offer. Fixture numbers stay labeled.
 */
import {
  CO2_G_PER_VEHICLE_MILE,
  DEFAULT_BAGS,
  DEFAULT_PARCELS,
  DEFAULT_SHIFT_START_MIN,
  ROUTING_SOLVER_REPLAY_DEFAULT_ENABLED,
  SCHEDULED_SHIFT_END_MIN,
  SHOP_DELIVERY_CENTS,
} from "./constants.ts";
import { dispatchDay, type DispatchDriver } from "./dispatch.ts";
import {
  fixtureOrdersFromStops,
  orderKeyFor,
  scoreRouteEconomics,
  type OrderMoney,
} from "./economics.ts";
import { ocDemandDay, ocDemandDays, type OcDemandDay, type OcDemandDayId } from "./fixtures/ocDemandDays.ts";
import { PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { co2Kg, combineDayScores, metersToMiles, scorePlan } from "./metrics.ts";
import { naivePlan, optimizeRoute } from "./optimize.ts";
import type { DayScore, RoutePlan, RoutingStop, Vehicle } from "./types.ts";

export const SOLVER_CONFIG_IDS = ["naive", "optimize", "dispatch-2", "dispatch-3"] as const;
export type SolverConfigId = (typeof SOLVER_CONFIG_IDS)[number];

export interface SolverConfig {
  id: SolverConfigId;
  solver: "naive" | "optimize" | "dispatch";
  drivers: number;
}

export const SOLVER_CONFIGS: Record<SolverConfigId, SolverConfig> = {
  naive: { id: "naive", solver: "naive", drivers: 1 },
  optimize: { id: "optimize", solver: "optimize", drivers: 1 },
  "dispatch-2": { id: "dispatch-2", solver: "dispatch", drivers: 2 },
  "dispatch-3": { id: "dispatch-3", solver: "dispatch", drivers: 3 },
};

/** Production solver under replay. Candidates are compared against this. */
export const BASELINE_SOLVER_CONFIG: SolverConfigId = "optimize";
export const CANDIDATE_SOLVER_CONFIGS: SolverConfigId[] = ["dispatch-2", "dispatch-3"];

export interface SolverKpis {
  onTimePct: number | null;
  miles: number;
  orders: number;
  milesPerOrder: number | null;
  prop22NetMarginCents: number | null;
  co2Kg: number;
  co2SavedKg: number;
  stops: number;
  feasible: boolean;
  lateStops: number;
  onTimeStops: number;
  untimedStops: number;
}

export interface SolverDayResult {
  dayId: OcDemandDayId | "supplied";
  serviceDate: string;
  fixture: boolean;
  config: SolverConfig;
  kpis: SolverKpis;
}

export interface KpiDiff {
  onTimePct: number | null;
  milesPerOrder: number | null;
  prop22NetMarginCents: number | null;
  co2SavedKg: number;
  miles: number;
}

export interface SolverComparison {
  dayId: SolverDayResult["dayId"];
  serviceDate: string;
  fixture: boolean;
  baseline: SolverDayResult;
  candidate: SolverDayResult;
  diff: KpiDiff;
}

export interface RegressionGate {
  id: string;
  dayId: string;
  config: SolverConfigId;
  metric: keyof SolverKpis | "beatsNaive";
  passed: boolean;
  actual: number | null;
  floor?: number;
  ceiling?: number;
  detail: string;
}

export interface SolverReplayReport {
  enabled: boolean;
  fixture: boolean;
  persisted: false;
  offers_created: false;
  assignments_written: false;
  baselineConfig: SolverConfigId;
  candidateConfigs: SolverConfigId[];
  days: SolverDayResult[];
  comparisons: SolverComparison[];
  gates: RegressionGate[];
  passed: boolean;
}

/**
 * Golden floors and ceilings for the production optimize solver on OC fixture
 * days. A later solver change that misses a gate fails CI.
 */
export const SOLVER_REPLAY_GATES: {
  dayId: OcDemandDayId;
  minOnTimePct: number;
  maxMilesPerOrder: number;
  minProp22NetMarginCents: number;
  minCo2SavedKg: number;
}[] = [
  { dayId: "oc-pilot-day", minOnTimePct: 100, maxMilesPerOrder: 6.2, minProp22NetMarginCents: 3200, minCo2SavedKg: 30 },
  { dayId: "oc-volume-day", minOnTimePct: 100, maxMilesPerOrder: 4.3, minProp22NetMarginCents: -3800, minCo2SavedKg: 0.2 },
  { dayId: "oc-coast-day", minOnTimePct: 100, maxMilesPerOrder: 5.9, minProp22NetMarginCents: 2700, minCo2SavedKg: 3 },
  { dayId: "oc-inland-day", minOnTimePct: 100, maxMilesPerOrder: 4.5, minProp22NetMarginCents: -3100, minCo2SavedKg: 14 },
];

const DEFAULT_VEHICLE: Vehicle = {
  bags: DEFAULT_BAGS,
  parcels: DEFAULT_PARCELS,
  shiftStartMin: DEFAULT_SHIFT_START_MIN,
  shiftEndMin: SCHEDULED_SHIFT_END_MIN,
};

/** True only when app_settings.routing_solver_replay.enabled is true. Missing means off. */
export function routingSolverReplayEnabled(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return (value as { enabled?: unknown }).enabled === true;
}

export function solverConfig(id: string): SolverConfig | null {
  return SOLVER_CONFIG_IDS.includes(id as SolverConfigId) ? SOLVER_CONFIGS[id as SolverConfigId] : null;
}

/** Same published bag ladder as packages/utils/src/ladder.ts. Fixture analytics only. */
function fixtureBagSubtotalCents(bags: number): number {
  const n = Math.max(0, Math.floor(Number.isFinite(bags) ? bags : 0));
  if (n <= 0) return 0;
  const tier = Math.max(500, 700 - 50 * (n - 1));
  return n * tier;
}

function uniqueOrderCount(stops: RoutingStop[]): number {
  const keys = new Set<string>();
  for (const stop of stops) {
    const key = orderKeyFor(stop);
    if (key) keys.add(key);
  }
  return keys.size;
}

function fixtureOrders(stops: RoutingStop[]): OrderMoney[] {
  const rows = fixtureOrdersFromStops(stops, fixtureBagSubtotalCents);
  return rows.map((row) => {
    if (row.kind === "shop") {
      return { ...row, revenueCents: SHOP_DELIVERY_CENTS, revenueSource: "delivery_fee" as const };
    }
    return row;
  });
}

function fleetDrivers(count: number, vehicle: Vehicle): DispatchDriver[] {
  return Array.from({ length: count }, (_, index) => ({
    driverId: `replay-${String(index + 1).padStart(2, "0")}`,
    vehicle,
  }));
}

function planRoutes(input: {
  config: SolverConfig;
  serviceDate: string;
  stops: RoutingStop[];
  depot: { lat: number; lng: number };
  vehicle: Vehicle;
}): { plans: { driverId: string | null; stops: RoutingStop[]; plan: RoutePlan }[]; naiveMiles: number } {
  const payload = {
    depot: input.depot,
    stops: input.stops,
    vehicle: input.vehicle,
    serviceDate: input.serviceDate,
  };
  if (input.config.solver === "dispatch") {
    const dispatched = dispatchDay({
      serviceDate: input.serviceDate,
      depot: input.depot,
      stops: input.stops,
      drivers: fleetDrivers(input.config.drivers, input.vehicle),
    });
    const plans = dispatched.assignments
      .filter((assignment) => assignment.stopIds.length > 0)
      .map((assignment) => {
        const assigned = input.stops.filter((stop) => assignment.stopIds.includes(stop.id));
        return { driverId: assignment.driverId, stops: assigned, plan: assignment.plan };
      });
    const naiveMiles = plans.reduce((sum, row) => {
      const naive = naivePlan({ ...payload, stops: row.stops });
      return sum + metersToMiles(naive.distanceMeters);
    }, 0);
    return { plans, naiveMiles };
  }
  const plan = input.config.solver === "naive" ? naivePlan(payload) : optimizeRoute(payload);
  const naive = naivePlan(payload);
  return {
    plans: [{ driverId: null, stops: input.stops, plan }],
    naiveMiles: metersToMiles(naive.distanceMeters),
  };
}

function kpisFor(input: {
  serviceDate: string;
  stops: RoutingStop[];
  plans: { driverId: string | null; stops: RoutingStop[]; plan: RoutePlan }[];
  naiveMiles: number;
  fixture: boolean;
}): SolverKpis {
  const scores: DayScore[] = input.plans.map((row) => scorePlan(row.plan, row.stops));
  const combined = combineDayScores(scores);
  const orders = uniqueOrderCount(input.stops);
  const money = input.fixture ? fixtureOrders(input.stops) : undefined;
  let margin = 0;
  let marginKnown = 0;
  for (const row of input.plans) {
    const scored = scoreRouteEconomics({
      driverId: row.driverId,
      serviceDate: input.serviceDate,
      plan: row.plan,
      stops: row.stops,
      orders: money,
      fixture: input.fixture,
    });
    for (const order of scored.orders) {
      if (order.marginBeforeWashCents == null) continue;
      margin += order.marginBeforeWashCents;
      marginKnown += 1;
    }
  }
  const miles = Number(combined.miles.toFixed(2));
  const naiveMiles = Number(input.naiveMiles.toFixed(2));
  const savedMiles = Math.max(0, naiveMiles - miles);
  return {
    onTimePct: combined.onTimePct,
    miles,
    orders,
    milesPerOrder: orders > 0 ? Number((miles / orders).toFixed(2)) : null,
    prop22NetMarginCents: marginKnown > 0 ? margin : null,
    co2Kg: Number(co2Kg(miles, CO2_G_PER_VEHICLE_MILE).toFixed(3)),
    co2SavedKg: Number(co2Kg(savedMiles, CO2_G_PER_VEHICLE_MILE).toFixed(3)),
    stops: combined.stops,
    feasible: input.plans.every((row) => row.plan.feasible),
    lateStops: combined.lateStops,
    onTimeStops: combined.onTimeStops,
    untimedStops: combined.untimedStops,
  };
}

export function replaySolverDay(input: {
  day: OcDemandDay | { id: "supplied"; serviceDate: string; stops: RoutingStop[] };
  config: SolverConfig;
  depot?: { lat: number; lng: number };
  vehicle?: Vehicle;
  fixture?: boolean;
}): SolverDayResult {
  const depot = input.depot ?? PILOT_DEPOT;
  const vehicle = input.vehicle ?? PILOT_VEHICLE ?? DEFAULT_VEHICLE;
  const fixture = input.fixture !== false && input.day.id !== "supplied";
  const planned = planRoutes({
    config: input.config,
    serviceDate: input.day.serviceDate,
    stops: input.day.stops,
    depot,
    vehicle,
  });
  return {
    dayId: input.day.id,
    serviceDate: input.day.serviceDate,
    fixture,
    config: input.config,
    kpis: kpisFor({
      serviceDate: input.day.serviceDate,
      stops: input.day.stops,
      plans: planned.plans,
      naiveMiles: planned.naiveMiles,
      fixture,
    }),
  };
}

function diffKpis(candidate: SolverKpis, baseline: SolverKpis): KpiDiff {
  return {
    onTimePct: candidate.onTimePct == null || baseline.onTimePct == null
      ? null
      : Number((candidate.onTimePct - baseline.onTimePct).toFixed(1)),
    milesPerOrder: candidate.milesPerOrder == null || baseline.milesPerOrder == null
      ? null
      : Number((candidate.milesPerOrder - baseline.milesPerOrder).toFixed(2)),
    prop22NetMarginCents: candidate.prop22NetMarginCents == null || baseline.prop22NetMarginCents == null
      ? null
      : candidate.prop22NetMarginCents - baseline.prop22NetMarginCents,
    co2SavedKg: Number((candidate.co2SavedKg - baseline.co2SavedKg).toFixed(3)),
    miles: Number((candidate.miles - baseline.miles).toFixed(2)),
  };
}

function gate(
  partial: Omit<RegressionGate, "passed"> & { passed: boolean },
): RegressionGate {
  return partial;
}

export function evaluateSolverGates(results: SolverDayResult[]): RegressionGate[] {
  const gates: RegressionGate[] = [];
  for (const spec of SOLVER_REPLAY_GATES) {
    const optimized = results.find((row) => row.dayId === spec.dayId && row.config.id === "optimize");
    const naive = results.find((row) => row.dayId === spec.dayId && row.config.id === "naive");
    if (!optimized) {
      gates.push(gate({
        id: `${spec.dayId}:optimize:missing`,
        dayId: spec.dayId,
        config: "optimize",
        metric: "onTimePct",
        passed: false,
        actual: null,
        detail: "production optimize result is missing",
      }));
      continue;
    }
    const onTime = optimized.kpis.onTimePct;
    gates.push(gate({
      id: `${spec.dayId}:optimize:onTimePct`,
      dayId: spec.dayId,
      config: "optimize",
      metric: "onTimePct",
      passed: onTime != null && onTime >= spec.minOnTimePct,
      actual: onTime,
      floor: spec.minOnTimePct,
      detail: `on-time % must stay at or above ${spec.minOnTimePct}`,
    }));
    gates.push(gate({
      id: `${spec.dayId}:optimize:milesPerOrder`,
      dayId: spec.dayId,
      config: "optimize",
      metric: "milesPerOrder",
      passed: optimized.kpis.milesPerOrder != null && optimized.kpis.milesPerOrder <= spec.maxMilesPerOrder,
      actual: optimized.kpis.milesPerOrder,
      ceiling: spec.maxMilesPerOrder,
      detail: `miles/order must stay at or below ${spec.maxMilesPerOrder}`,
    }));
    gates.push(gate({
      id: `${spec.dayId}:optimize:prop22NetMarginCents`,
      dayId: spec.dayId,
      config: "optimize",
      metric: "prop22NetMarginCents",
      passed: optimized.kpis.prop22NetMarginCents != null
        && optimized.kpis.prop22NetMarginCents >= spec.minProp22NetMarginCents,
      actual: optimized.kpis.prop22NetMarginCents,
      floor: spec.minProp22NetMarginCents,
      detail: `Prop 22 net margin must stay at or above ${spec.minProp22NetMarginCents} cents`,
    }));
    gates.push(gate({
      id: `${spec.dayId}:optimize:co2SavedKg`,
      dayId: spec.dayId,
      config: "optimize",
      metric: "co2SavedKg",
      passed: optimized.kpis.co2SavedKg >= spec.minCo2SavedKg,
      actual: optimized.kpis.co2SavedKg,
      floor: spec.minCo2SavedKg,
      detail: `CO2 saved versus naive seq must stay at or above ${spec.minCo2SavedKg} kg`,
    }));
    if (naive) {
      const beatsOnTime = optimized.kpis.onTimePct == null || naive.kpis.onTimePct == null
        ? true
        : optimized.kpis.onTimePct >= naive.kpis.onTimePct;
      const beatsMiles = optimized.kpis.milesPerOrder == null || naive.kpis.milesPerOrder == null
        ? true
        : optimized.kpis.milesPerOrder <= naive.kpis.milesPerOrder;
      gates.push(gate({
        id: `${spec.dayId}:optimize:beatsNaive`,
        dayId: spec.dayId,
        config: "optimize",
        metric: "beatsNaive",
        passed: beatsOnTime && beatsMiles && optimized.kpis.miles <= naive.kpis.miles,
        actual: optimized.kpis.milesPerOrder,
        detail: "production optimize must not lose on-time % or miles/order versus naive seq",
      }));
    }
  }
  return gates;
}

export function compareSolverReplay(input?: {
  enabled?: boolean;
  days?: OcDemandDay[];
  baseline?: SolverConfigId;
  candidates?: SolverConfigId[];
  includeNaive?: boolean;
}): SolverReplayReport {
  const days = input?.days ?? ocDemandDays();
  const baselineId = input?.baseline ?? BASELINE_SOLVER_CONFIG;
  const candidateIds = input?.candidates ?? CANDIDATE_SOLVER_CONFIGS;
  const baseline = solverConfig(baselineId) ?? SOLVER_CONFIGS.optimize;
  const configs: SolverConfig[] = [];
  if (input?.includeNaive !== false) configs.push(SOLVER_CONFIGS.naive);
  if (!configs.some((row) => row.id === baseline.id)) configs.push(baseline);
  for (const id of candidateIds) {
    const config = solverConfig(id);
    if (config && !configs.some((row) => row.id === config.id)) configs.push(config);
  }

  const results: SolverDayResult[] = [];
  for (const day of days) {
    for (const config of configs) {
      results.push(replaySolverDay({ day, config, fixture: true }));
    }
  }

  const comparisons: SolverComparison[] = [];
  for (const day of days) {
    const baselineRow = results.find((row) => row.dayId === day.id && row.config.id === baseline.id);
    if (!baselineRow) continue;
    for (const id of candidateIds) {
      const candidateRow = results.find((row) => row.dayId === day.id && row.config.id === id);
      if (!candidateRow) continue;
      comparisons.push({
        dayId: day.id,
        serviceDate: day.serviceDate,
        fixture: true,
        baseline: baselineRow,
        candidate: candidateRow,
        diff: diffKpis(candidateRow.kpis, baselineRow.kpis),
      });
    }
  }

  const gates = evaluateSolverGates(results);
  return {
    enabled: input?.enabled === true,
    fixture: true,
    persisted: false,
    offers_created: false,
    assignments_written: false,
    baselineConfig: baseline.id,
    candidateConfigs: candidateIds,
    days: results,
    comparisons,
    gates,
    passed: gates.every((row) => row.passed),
  };
}

export function compareSolverReplayDay(id: string): SolverReplayReport | null {
  const day = ocDemandDay(id);
  if (!day) return null;
  return compareSolverReplay({ days: [day] });
}

export { ROUTING_SOLVER_REPLAY_DEFAULT_ENABLED };
