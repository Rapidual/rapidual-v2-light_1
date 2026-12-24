import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { compareReplay } from "./metrics.ts";
import { naivePlan, optimizeRoute } from "./optimize.ts";
import type { OptimizeInput, ReplayReport, RoutingStop, Vehicle } from "./types.ts";

export function replayDay(input: {
  serviceDate: string;
  stops: RoutingStop[];
  depot?: OptimizeInput["depot"];
  vehicle?: Vehicle;
}): ReplayReport {
  const payload: OptimizeInput = {
    depot: input.depot ?? PILOT_DEPOT,
    stops: input.stops,
    vehicle: input.vehicle ?? PILOT_VEHICLE,
    serviceDate: input.serviceDate,
  };
  return compareReplay(input.serviceDate, optimizeRoute(payload), naivePlan(payload));
}

export function replayOcPilot(): ReplayReport {
  const day = ocPilotDay();
  return replayDay(day);
}
