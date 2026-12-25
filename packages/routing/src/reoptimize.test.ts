import { describe, expect, it } from "vitest";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { optimizeRoute } from "./optimize.ts";
import { reoptimizeRoute, STABLE_ETA_MIN } from "./reoptimize.ts";
import type { RoutingStop } from "./types.ts";

const depot = PILOT_DEPOT;
const vehicle = PILOT_VEHICLE;

function stop(partial: Partial<RoutingStop> & Pick<RoutingStop, "id" | "kind" | "lat" | "lng">): RoutingStop {
  return { units: 1, ...partial };
}

const mixed: RoutingStop[] = [
  stop({ id: "ret-a", kind: "laundry_return", lat: 33.68, lng: -117.83, units: 2, orderId: "o1", windowEndMin: 12 * 60, seq: 1 }),
  stop({ id: "pu-b", kind: "laundry_pickup", lat: 33.70, lng: -117.82, units: 2, orderId: "o2", windowStartMin: 11 * 60, windowEndMin: 14 * 60, seq: 2 }),
  stop({ id: "st-c", kind: "retail_store_pickup", lat: 33.6905, lng: -117.886, units: 1, retailOrderId: "r1", seq: 3 }),
  stop({ id: "dr-c", kind: "retail_dropoff", lat: 33.66, lng: -117.91, units: 1, retailOrderId: "r1", windowEndMin: 17 * 60, seq: 4 }),
];

function morning() {
  return optimizeRoute({ depot, stops: mixed, vehicle, serviceDate: "2026-12-28" });
}

function openIds(plan: { sequence: { id: string; kind: string }[] }, done: Set<string>) {
  return plan.sequence.filter((stop) => stop.kind !== "depot_unload" && !done.has(stop.id)).map((stop) => stop.id);
}

describe("reoptimizeRoute", () => {
  it("keeps the current stop first after a completion and holds stable ETAs", () => {
    const plan = morning();
    const first = plan.sequence.find((stop) => stop.kind !== "depot_unload")!;
    const stops = mixed.map((stop) => stop.id === first.id ? { ...stop, status: "completed" } : stop);
    const next = plan.sequence.find((stop) => stop.kind !== "depot_unload" && stop.id !== first.id)!;
    const withCurrent = stops.map((stop) => stop.id === next.id ? { ...stop, status: "enroute" } : stop);
    const result = reoptimizeRoute({
      depot,
      stops: withCurrent,
      vehicle,
      serviceDate: "2026-12-28",
      nowMin: first.etaMin + 4,
      trigger: "completed",
      currentStopId: next.id,
      origin: { lat: first.lat, lng: first.lng },
      cachedPlan: plan,
      offline: true,
    });
    expect(result.keptCurrent).toBe(true);
    expect(result.offline).toBe(true);
    expect(result.plan.matrixSource).toBe("fallback");
    const remaining = openIds(result.plan, new Set([first.id]));
    expect(remaining[0]).toBe(next.id);
    expect(result.stableEtas).toBeGreaterThanOrEqual(0);
    expect(STABLE_ETA_MIN).toBe(2);
  });

  it("inserts an added stop without moving the current stop", () => {
    const plan = morning();
    const current = plan.sequence.find((stop) => stop.kind !== "depot_unload")!;
    const stops = mixed.map((stop) => stop.id === current.id ? { ...stop, status: "enroute" } : stop);
    stops.push(stop({
      id: "pu-new",
      kind: "laundry_pickup",
      lat: 33.69,
      lng: -117.84,
      units: 1,
      orderId: "o3",
      windowStartMin: 11 * 60,
      windowEndMin: 16 * 60,
    }));
    const result = reoptimizeRoute({
      depot,
      stops,
      vehicle,
      serviceDate: "2026-12-28",
      nowMin: 9 * 60,
      trigger: "added",
      currentStopId: current.id,
      cachedPlan: plan,
      offline: true,
    });
    expect(result.keptCurrent).toBe(true);
    expect(result.remainingIds).toContain("pu-new");
    expect(result.remainingIds[0]).toBe(current.id);
    expect(result.remainingIds.indexOf("st-c")).toBeLessThan(result.remainingIds.indexOf("dr-c"));
  });

  it("drops a skipped stop and keeps the current stop", () => {
    const plan = morning();
    const current = plan.sequence.find((stop) => stop.kind !== "depot_unload")!;
    const skip = mixed.find((stop) => stop.id !== current.id && stop.kind === "laundry_pickup")!;
    const stops = mixed.map((stop) => {
      if (stop.id === current.id) return { ...stop, status: "enroute" };
      if (stop.id === skip.id) return { ...stop, status: "exception" };
      return stop;
    });
    const result = reoptimizeRoute({
      depot,
      stops,
      vehicle,
      serviceDate: "2026-12-28",
      nowMin: 9 * 60 + 30,
      trigger: "skipped",
      currentStopId: current.id,
      cachedPlan: plan,
      offline: true,
    });
    expect(result.remainingIds).not.toContain(skip.id);
    expect(result.remainingIds[0]).toBe(current.id);
    expect(result.keptCurrent).toBe(true);
  });

  it("reorders when the driver is late, and still finishes the current stop first", () => {
    const plan = morning();
    const current = plan.sequence.find((stop) => stop.kind !== "depot_unload")!;
    const stops = mixed.map((stop) => stop.id === current.id ? { ...stop, status: "enroute" } : stop);
    const result = reoptimizeRoute({
      depot,
      stops,
      vehicle,
      serviceDate: "2026-12-28",
      nowMin: 15 * 60,
      trigger: "late",
      currentStopId: current.id,
      cachedPlan: plan,
      offline: true,
    });
    expect(result.keptCurrent).toBe(true);
    expect(result.remainingIds[0]).toBe(current.id);
    expect(result.plan.sequence.some((stop) => stop.lateMin > 0)).toBe(true);
  });

  it("replays the cached plan offline on the golden OC day", () => {
    const day = ocPilotDay();
    const plan = optimizeRoute({ depot, stops: day.stops, vehicle, serviceDate: day.serviceDate });
    const first = plan.sequence.find((stop) => stop.kind !== "depot_unload")!;
    const stops = day.stops.map((stop) => stop.id === first.id ? { ...stop, status: "completed" } : stop);
    const result = reoptimizeRoute({
      depot,
      stops,
      vehicle,
      serviceDate: day.serviceDate,
      nowMin: first.etaMin + 4,
      trigger: "completed",
      origin: { lat: first.lat, lng: first.lng },
      cachedPlan: plan,
      offline: true,
    });
    expect(result.offline).toBe(true);
    expect(result.plan.feasible).toBe(true);
    expect(result.remainingIds).toHaveLength(day.stops.length - 1);
    expect(result.plan.distanceMeters).toBeGreaterThan(0);
  });

  it("keeps a finished stop that was completed out of plan order, in completion order", () => {
    const plan = morning();
    const planned = plan.sequence.filter((stop) => stop.kind !== "depot_unload");
    const later = planned.at(-1)!;
    const earlier = planned[0]!;
    const stops = mixed.map((stop) => {
      if (stop.id === later.id) return { ...stop, status: "completed", completedAt: "2026-12-28T17:00:00.000Z" };
      if (stop.id === earlier.id) return { ...stop, status: "completed", completedAt: "2026-12-28T18:00:00.000Z" };
      return stop;
    });
    const result = reoptimizeRoute({
      depot,
      stops,
      vehicle,
      serviceDate: "2026-12-28",
      nowMin: 12 * 60,
      trigger: "completed",
      cachedPlan: plan,
      offline: true,
    });
    const finished = result.plan.sequence.filter((stop) => stop.id === later.id || stop.id === earlier.id).map((stop) => stop.id);
    expect(finished).toEqual([later.id, earlier.id]);
    expect(result.plan.sequence.some((stop) => stop.id === later.id)).toBe(true);
    expect(result.plan.sequence.at(-1)?.kind).toBe("depot_unload");
    expect(result.plan.sequence.at(-1)?.etaMin).toBeGreaterThan(0);
  });

  it("marks a windowed stop late once its stored window is on the stop", () => {
    const stops = mixed.map((stop) => stop.id === "pu-b" ? { ...stop, windowEndMin: 8 * 60 } : stop);
    const result = reoptimizeRoute({
      depot,
      stops,
      vehicle,
      serviceDate: "2026-12-28",
      nowMin: 9 * 60,
      trigger: "late",
      offline: true,
    });
    expect(result.plan.sequence.find((stop) => stop.id === "pu-b")?.lateMin).toBeGreaterThan(0);
  });

  it("refuses Christmas", () => {
    const result = reoptimizeRoute({
      depot,
      stops: mixed,
      vehicle,
      serviceDate: "2026-12-25",
      nowMin: 9 * 60,
      trigger: "added",
      offline: true,
    });
    expect(result.plan.feasible).toBe(false);
    expect(result.plan.violations).toContain("closed date");
  });
});
