import { INSERTION_MAX_ADDED_MINUTES } from "./constants.ts";
import { fallbackMatrix } from "./geo.ts";
import { optimizeRoute } from "./optimize.ts";
import type {
  InsertionCandidate,
  LiveRoute,
  RankedOffer,
  RoutingStop,
} from "./types.ts";

export interface InsertionRequest {
  enabled: boolean;
  candidate: InsertionCandidate;
  routes: LiveRoute[];
  maxAddedMinutes?: number;
}

export interface InsertionResult {
  enabled: boolean;
  offers: RankedOffer[];
  reason: string;
}

function risk(plan: { lateStops: number; onTimeStops: number; sequence: { lateMin: number }[] }): number {
  const windowed = plan.lateStops + plan.onTimeStops;
  const lateMin = plan.sequence.reduce((sum, stop) => sum + stop.lateMin, 0);
  const lateShare = windowed === 0 ? 0 : plan.lateStops / windowed;
  return Math.min(1, lateShare + lateMin / 60);
}

function withCandidate(route: LiveRoute, extra: RoutingStop[]) {
  const stops = [...route.stops, ...extra];
  const matrix = fallbackMatrix([
    { id: "__depot__", ...route.depot },
    ...stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng })),
  ]);
  return optimizeRoute({
    depot: route.depot,
    stops,
    vehicle: route.vehicle,
    origin: route.origin,
    serviceDate: route.serviceDate,
    matrix,
  });
}

/** Rank live routes for a new pickup or store order. Never creates a driver offer. */
export function rankInsertion(request: InsertionRequest): InsertionResult {
  if (!request.enabled) {
    return { enabled: false, offers: [], reason: "routing_insertion is off" };
  }
  const maxAdded = request.maxAddedMinutes ?? INSERTION_MAX_ADDED_MINUTES;
  const offers: RankedOffer[] = [];
  for (const route of request.routes) {
    const next = withCandidate(route, request.candidate.stops);
    const addedMinutes = (next.durationSeconds - route.plan.durationSeconds) / 60;
    const addedMeters = next.distanceMeters - route.plan.distanceMeters;
    const onTimeRisk = risk(next);
    const over = addedMinutes > maxAdded + 1e-6;
    const feasible = next.feasible && !over && next.lateStops <= route.plan.lateStops;
    offers.push({
      driverId: route.driverId,
      addedMinutes: Number(addedMinutes.toFixed(2)),
      addedMeters: Number(addedMeters.toFixed(1)),
      onTimeRisk: Number(onTimeRisk.toFixed(3)),
      feasible,
      reason: !next.feasible
        ? next.violations[0] ?? "infeasible"
        : over
          ? `adds ${addedMinutes.toFixed(1)} min, over ${maxAdded}`
          : next.lateStops > route.plan.lateStops
            ? "would miss a promised window"
            : "fits",
      sequenceIds: next.sequence.map((stop) => stop.id),
    });
  }
  offers.sort((a, b) => {
    if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
    if (a.addedMinutes !== b.addedMinutes) return a.addedMinutes - b.addedMinutes;
    if (a.onTimeRisk !== b.onTimeRisk) return a.onTimeRisk - b.onTimeRisk;
    return a.driverId < b.driverId ? -1 : 1;
  });
  return { enabled: true, offers, reason: "ranked" };
}
