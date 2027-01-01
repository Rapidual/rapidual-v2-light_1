import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { planNewportDec31 } from "./newport.ts";
import { combineDayScores, compareReplay } from "./metrics.ts";
import { naivePlan, optimizeRoute } from "./optimize.ts";
import type {
  DailyReplayReport,
  OptimizeInput,
  ReplayReport,
  ReplaySource,
  RoutingStop,
  TravelMatrix,
  Vehicle,
} from "./types.ts";
import type { EtaModel } from "./eta.ts";

export type HostedReplayStop = RoutingStop & { driverId?: string | null };

export function replayDay(input: {
  serviceDate: string;
  stops: RoutingStop[];
  depot?: OptimizeInput["depot"];
  vehicle?: Vehicle;
  matrix?: TravelMatrix;
  etaModel?: EtaModel | null;
  source?: ReplaySource;
}): ReplayReport {
  const payload: OptimizeInput = {
    depot: input.depot ?? PILOT_DEPOT,
    stops: input.stops,
    vehicle: input.vehicle ?? PILOT_VEHICLE,
    serviceDate: input.serviceDate,
    matrix: input.matrix,
    etaModel: input.etaModel,
  };
  return compareReplay(
    input.serviceDate,
    optimizeRoute(payload),
    naivePlan(payload),
    input.stops,
    input.source ?? "supplied",
  );
}

export function replayOcPilot(): ReplayReport {
  const day = ocPilotDay();
  return replayDay({ ...day, source: "fixture" });
}

export function replayNewportDec31(): ReplayReport {
  return planNewportDec31().replay;
}

export function groupStopsByDriver(stops: HostedReplayStop[]): { driverId: string | null; stops: RoutingStop[] }[] {
  const groups = new Map<string, RoutingStop[]>();
  const order: (string | null)[] = [];
  for (const stop of stops) {
    const driverId = stop.driverId ?? null;
    const key = driverId ?? "";
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(driverId);
    }
    const { driverId: _driverId, ...rest } = stop;
    groups.get(key)!.push(rest);
  }
  return order.map((driverId) => ({
    driverId,
    stops: (groups.get(driverId ?? "") ?? []).slice().sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || (a.id < b.id ? -1 : 1)),
  }));
}

function combineReports(serviceDate: string, reports: ReplayReport[], source: ReplaySource): ReplayReport {
  const optimized = combineDayScores(reports.map((row) => row.optimized));
  const naive = combineDayScores(reports.map((row) => row.naive));
  return {
    serviceDate,
    optimized,
    naive,
    milesSaved: Number((naive.miles - optimized.miles).toFixed(2)),
    source,
    fixture: source === "fixture",
  };
}

/** Replay each driver's hosted stops. Unassigned stops stay in their own group. */
export function replayHostedDay(input: {
  serviceDate: string;
  stops: HostedReplayStop[];
  depot?: OptimizeInput["depot"];
  vehicle?: Vehicle;
  etaModel?: EtaModel | null;
  matrices?: Record<string, TravelMatrix>;
}): { hosted: ReplayReport | null; drivers: DailyReplayReport["drivers"] } {
  if (input.stops.length === 0) return { hosted: null, drivers: [] };
  const groups = groupStopsByDriver(input.stops);
  const drivers = groups.map((group) => {
    const key = group.driverId ?? "";
    return {
      driverId: group.driverId,
      report: replayDay({
        serviceDate: input.serviceDate,
        stops: group.stops,
        depot: input.depot,
        vehicle: input.vehicle,
        matrix: input.matrices?.[key],
        etaModel: input.etaModel,
        source: "hosted",
      }),
    };
  });
  return {
    hosted: combineReports(input.serviceDate, drivers.map((row) => row.report), "hosted"),
    drivers,
  };
}

export function dailyReplayReport(input: {
  serviceDate: string;
  hostedStops: HostedReplayStop[];
  depot?: OptimizeInput["depot"];
  vehicle?: Vehicle;
  etaModel?: EtaModel | null;
  matrices?: Record<string, TravelMatrix>;
}): DailyReplayReport {
  const fixtureReport = replayOcPilot();
  const hosted = replayHostedDay({
    serviceDate: input.serviceDate,
    stops: input.hostedStops,
    depot: input.depot,
    vehicle: input.vehicle,
    etaModel: input.etaModel,
    matrices: input.matrices,
  });
  return {
    serviceDate: input.serviceDate,
    source: "daily",
    persisted: false,
    hostedStops: input.hostedStops.length,
    fixtureReport,
    hosted: hosted.hosted,
    drivers: hosted.drivers,
    gap: hosted.hosted ? null : "No hosted stops for this service date.",
  };
}

export type ReplayFixture = "oc-pilot-day" | "newport-dec-31";

export type ReplayMode =
  | { mode: "fixture"; fixture: ReplayFixture }
  | { mode: "hosted"; serviceDate: string }
  | { mode: "supplied"; serviceDate: string }
  | { mode: "error"; error: string };

/** A service date with no stops loads that day. Stops in the body are replayed as sent. */
export function replayMode(body: {
  fixture?: string;
  service_date?: string;
  stops?: unknown[] | null;
}): ReplayMode {
  const stops = body.stops ?? [];
  if (stops.length > 0) {
    if (!body.service_date) return { mode: "error", error: "service_date required" };
    return { mode: "supplied", serviceDate: body.service_date };
  }
  if (body.service_date) return { mode: "hosted", serviceDate: body.service_date };
  if (!body.fixture || body.fixture === "oc-pilot-day") return { mode: "fixture", fixture: "oc-pilot-day" };
  if (body.fixture === "newport-dec-31") return { mode: "fixture", fixture: "newport-dec-31" };
  return { mode: "error", error: "unknown fixture" };
}
