import { isDrivingDay, returnDate } from "./calendar.ts";
import {
  NEWPORT_COAST_ROUTE_ID,
  NEWPORT_DEC31_DATE,
  newportDec31Day,
  PILOT_DEPOT,
  PILOT_VEHICLE,
} from "./fixtures/ocPilot.ts";
import { naivePlan, optimizeRoute } from "./optimize.ts";
import { compareReplay } from "./metrics.ts";
import type { EtaModel } from "./eta.ts";
import type {
  OptimizeInput,
  ReplayReport,
  RoutePlan,
  RoutingStop,
  TravelMatrix,
  Vehicle,
} from "./types.ts";

const CONTRACT = "routing.v1" as const;

export interface NewportDec31Plan {
  contract: typeof CONTRACT;
  routeId: typeof NEWPORT_COAST_ROUTE_ID;
  serviceDate: string;
  returnDate: string;
  fixture: boolean;
  persisted: false;
  customer_metrics: "coming_soon" | "ready";
  offers_created: false;
  scheduledHours: { startMin: number; endMin: number };
  plan: RoutePlan;
  replay: ReplayReport;
  gap: string | null;
}

function emptyPlan(serviceDate: string, violation: string): RoutePlan {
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
    feasible: false,
    violations: [violation],
    lateWindows: [],
    matrixSource: "fallback",
    peakBags: 0,
    peakParcels: 0,
    dueBackOrder: [],
  };
}

function emptyReplay(serviceDate: string, fixture: boolean): ReplayReport {
  const zero = {
    distanceMeters: 0,
    miles: 0,
    stops: 0,
    hours: 0,
    stopsPerHour: 0,
    onTimePct: null,
    onTimeStops: 0,
    lateStops: 0,
    untimedStops: 0,
  };
  return {
    serviceDate,
    optimized: zero,
    naive: zero,
    milesSaved: 0,
    source: fixture ? "fixture" : "supplied",
    fixture,
  };
}

/**
 * Plan the one-time Newport Beach pickup on 2026-12-31.
 * Fixture centroids are used when stops are omitted. Hosted or admin stops may be sent later.
 * Does not persist, does not write assignments, and does not create driver offers.
 */
export function planNewportDec31(input: {
  serviceDate?: string;
  stops?: RoutingStop[];
  depot?: OptimizeInput["depot"];
  vehicle?: Vehicle;
  matrix?: TravelMatrix;
  etaModel?: EtaModel | null;
} = {}): NewportDec31Plan {
  const serviceDate = input.serviceDate ?? NEWPORT_DEC31_DATE;
  const fixtureDay = newportDec31Day();
  const usingFixture = input.stops == null;
  const stops = usingFixture ? fixtureDay.stops : input.stops!;
  const depot = input.depot ?? PILOT_DEPOT;
  const vehicle = input.vehicle ?? PILOT_VEHICLE;
  const scheduledHours = { startMin: vehicle.shiftStartMin, endMin: vehicle.shiftEndMin };
  const ready = returnDate(NEWPORT_DEC31_DATE);

  const base = {
    contract: CONTRACT,
    routeId: NEWPORT_COAST_ROUTE_ID as typeof NEWPORT_COAST_ROUTE_ID,
    serviceDate,
    returnDate: ready,
    fixture: usingFixture,
    persisted: false as const,
    customer_metrics: "coming_soon" as const,
    offers_created: false as const,
    scheduledHours,
  };

  if (serviceDate !== NEWPORT_DEC31_DATE) {
    return {
      ...base,
      plan: emptyPlan(serviceDate, "not the Newport extra pickup day"),
      replay: emptyReplay(serviceDate, usingFixture),
      gap: "This planner covers the one-time Newport Beach pickup on 2026-12-31.",
    };
  }

  if (!isDrivingDay(serviceDate)) {
    return {
      ...base,
      plan: emptyPlan(serviceDate, "closed date"),
      replay: emptyReplay(serviceDate, usingFixture),
      gap: "closed date",
    };
  }

  if (stops.length === 0) {
    return {
      ...base,
      plan: emptyPlan(serviceDate, "no stops"),
      replay: emptyReplay(serviceDate, usingFixture),
      gap: "No Newport Beach stops for this service date.",
    };
  }

  const payload: OptimizeInput = {
    depot,
    stops,
    vehicle,
    serviceDate,
    matrix: input.matrix,
    etaModel: input.etaModel,
  };
  const plan = optimizeRoute(payload);
  const replay = compareReplay(
    serviceDate,
    plan,
    naivePlan(payload),
    stops,
    usingFixture ? "fixture" : "supplied",
  );
  return {
    ...base,
    plan,
    replay,
    gap: null,
  };
}
