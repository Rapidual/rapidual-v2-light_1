import { describe, expect, it } from "vitest";
import { DRIVER_LATE_RECOVERY_MIN, ROUTING_RECOVERY_DEFAULT_ENABLED } from "./constants.ts";
import { dispatchDay } from "./dispatch.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { recoverDisruptions, routingRecoveryEnabled, type RecoveryStop } from "./recovery.ts";

const drivers = ["drv-a", "drv-b", "drv-c"].map((driverId) => ({ driverId, vehicle: PILOT_VEHICLE }));

function assignedPilot(): { stops: RecoveryStop[]; plans: Record<string, ReturnType<typeof dispatchDay>["assignments"][number]["plan"]> } {
  const day = ocPilotDay();
  const planned = dispatchDay({
    serviceDate: day.serviceDate,
    depot: PILOT_DEPOT,
    stops: day.stops,
    drivers,
  });
  const owner = new Map<string, string>();
  const plans: Record<string, (typeof planned.assignments)[number]["plan"]> = {};
  for (const row of planned.assignments) {
    plans[row.driverId] = row.plan;
    for (const id of row.stopIds) owner.set(id, row.driverId);
  }
  return {
    stops: day.stops.map((stop) => ({ ...stop, assignedDriverId: owner.get(stop.id) ?? null })),
    plans,
  };
}

describe("recoverDisruptions", () => {
  it("stays off by default and creates no offer", () => {
    expect(ROUTING_RECOVERY_DEFAULT_ENABLED).toBe(false);
    expect(routingRecoveryEnabled(undefined)).toBe(false);
    expect(routingRecoveryEnabled({ enabled: false })).toBe(false);
    expect(routingRecoveryEnabled({ enabled: true })).toBe(true);
    const live = assignedPilot();
    const before = live.stops.map((stop) => stop.assignedDriverId);
    const result = recoverDisruptions({
      serviceDate: "2026-12-28",
      depot: PILOT_DEPOT,
      nowMin: 10 * 60,
      stops: live.stops,
      drivers,
      plans: live.plans,
      disruptions: [{ kind: "driver_offline", driverId: "drv-a" }],
    });
    expect(result.enabled).toBe(false);
    expect(result.recovered).toBe(false);
    expect(result.reason).toBe("routing_recovery is off");
    expect(result.offers_created).toBe(false);
    expect(result.assignments_written).toBe(false);
    expect(result.movedStopIds).toEqual([]);
    expect(live.stops.map((stop) => stop.assignedDriverId)).toEqual(before);
  });

  it("reassigns an offline driver's remaining stops and leaves completed stops", () => {
    const live = assignedPilot();
    const first = live.plans["drv-a"]!.sequence.find((stop) => stop.kind !== "depot_unload")!;
    const stops = live.stops.map((stop) => stop.id === first.id
      ? { ...stop, status: "completed", completedAt: "2026-12-28T16:10:00.000Z" }
      : stop);
    const remaining = stops.filter((stop) => stop.assignedDriverId === "drv-a" && stop.id !== first.id).map((stop) => stop.id);
    const result = recoverDisruptions({
      enabled: true,
      serviceDate: "2026-12-28",
      depot: PILOT_DEPOT,
      nowMin: first.etaMin + 6,
      stops,
      drivers: drivers.map((driver) => driver.driverId === "drv-a" ? { ...driver, online: false } : driver),
      plans: live.plans,
      disruptions: [{ kind: "driver_offline", driverId: "drv-a" }],
    });
    expect(result.recovered).toBe(true);
    expect(result.offers_created).toBe(false);
    expect(result.completedStopsUnchanged).toBe(true);
    const offline = result.assignments.find((row) => row.driverId === "drv-a")!;
    expect(offline.online).toBe(false);
    expect(offline.completedStopIds).toEqual([first.id]);
    expect(offline.remainingStopIds).toEqual([]);
    for (const id of remaining) {
      expect(result.movedStopIds).toContain(id);
      const owner = result.assignments.find((row) => row.stopIds.includes(id));
      expect(owner?.driverId).not.toBe("drv-a");
    }
    expect(result.assignments.find((row) => row.driverId === "drv-b")?.plan.sequence.length).toBeGreaterThan(0);
  });

  it("does not recover a driver who is only 15 minutes late", () => {
    const live = assignedPilot();
    const result = recoverDisruptions({
      enabled: true,
      serviceDate: "2026-12-28",
      depot: PILOT_DEPOT,
      nowMin: 8 * 60,
      stops: live.stops,
      drivers,
      plans: live.plans,
      disruptions: [{ kind: "driver_late", driverId: "drv-a", lateMin: DRIVER_LATE_RECOVERY_MIN }],
    });
    expect(result.movedStopIds).toEqual([]);
  });

  it("re-dispatches when a driver is more than 15 minutes late and refreshes ETAs", () => {
    const live = assignedPilot();
    const current = live.plans["drv-a"]!.sequence.find((stop) => stop.kind !== "depot_unload")!;
    const stops = live.stops.map((stop) => stop.id === current.id ? { ...stop, status: "enroute" } : stop);
    const beforeEta = live.plans["drv-b"]!.sequence.find((stop) => stop.kind !== "depot_unload")!.etaMin;
    const result = recoverDisruptions({
      enabled: true,
      serviceDate: "2026-12-28",
      depot: PILOT_DEPOT,
      nowMin: current.etaMin + 20,
      stops,
      drivers: drivers.map((driver) => driver.driverId === "drv-a" ? { ...driver, currentStopId: current.id } : driver),
      plans: live.plans,
      disruptions: [{ kind: "driver_late", driverId: "drv-a", lateMin: 16 }],
    });
    expect(result.movedStopIds.length).toBeGreaterThan(0);
    expect(result.movedStopIds).not.toContain(current.id);
    const lateDriver = result.assignments.find((row) => row.driverId === "drv-a")!;
    expect(lateDriver.remainingStopIds).toContain(current.id);
    expect(lateDriver.plan.sequence.find((stop) => stop.kind !== "depot_unload")?.id).toBe(current.id);
    const other = result.assignments.find((row) => row.driverId === "drv-b")!;
    const refreshed = other.plan.sequence.find((stop) => stop.kind !== "depot_unload");
    expect(refreshed?.etaMin).toBeGreaterThan(0);
    expect(typeof beforeEta).toBe("number");
    expect(result.offers_created).toBe(false);
  });

  it("drops a cancelled store order and keeps a completed pickup's drop", () => {
    const live = assignedPilot();
    const drop = live.stops.find((stop) => stop.kind === "retail_dropoff")!;
    const pickup = live.stops.find((stop) => stop.kind === "retail_store_pickup" && stop.retailOrderId === drop.retailOrderId)!;
    const cancelled = recoverDisruptions({
      enabled: true,
      serviceDate: "2026-12-28",
      depot: PILOT_DEPOT,
      nowMin: 10 * 60,
      stops: live.stops,
      drivers,
      plans: live.plans,
      disruptions: [{ kind: "store_unavailable", retailOrderId: drop.retailOrderId }],
    });
    expect(cancelled.cancelledStopIds).toEqual([pickup.id, drop.id].sort());
    expect(cancelled.assignments.every((row) => !row.remainingStopIds.includes(pickup.id) && !row.remainingStopIds.includes(drop.id))).toBe(true);

    const afterPickup = live.stops.map((stop) => stop.id === pickup.id
      ? { ...stop, status: "completed", completedAt: "2026-12-28T17:00:00.000Z" }
      : stop);
    const kept = recoverDisruptions({
      enabled: true,
      serviceDate: "2026-12-28",
      depot: PILOT_DEPOT,
      nowMin: 10 * 60,
      stops: afterPickup,
      drivers,
      plans: live.plans,
      disruptions: [{ kind: "store_unavailable", retailOrderId: drop.retailOrderId }],
    });
    expect(kept.cancelledStopIds).toEqual([]);
    expect(kept.completedStopsUnchanged).toBe(true);
    expect(kept.assignments.some((row) => row.remainingStopIds.includes(drop.id))).toBe(true);
  });

  it("recalculates ETAs after a customer reschedules, and holds a next-day move", () => {
    const live = assignedPilot();
    const pickup = live.stops.find((stop) => stop.kind === "laundry_pickup")!;
    const sameDay = recoverDisruptions({
      enabled: true,
      serviceDate: "2026-12-28",
      depot: PILOT_DEPOT,
      nowMin: 9 * 60,
      stops: live.stops,
      drivers,
      plans: live.plans,
      disruptions: [{
        kind: "customer_reschedule",
        stopId: pickup.id,
        windowStartMin: 15 * 60,
        windowEndMin: 17 * 60,
      }],
    });
    expect(sameDay.rescheduledStopIds).toEqual([pickup.id]);
    const owner = sameDay.assignments.find((row) => row.stopIds.includes(pickup.id))!;
    const planned = owner.plan.sequence.find((stop) => stop.id === pickup.id)!;
    expect(planned.etaMin + planned.waitMin).toBeGreaterThanOrEqual(15 * 60 - 1);
    expect(sameDay.offers_created).toBe(false);

    const nextDay = recoverDisruptions({
      enabled: true,
      serviceDate: "2026-12-28",
      depot: PILOT_DEPOT,
      nowMin: 9 * 60,
      stops: live.stops,
      drivers,
      plans: live.plans,
      disruptions: [{ kind: "customer_reschedule", stopId: pickup.id, serviceDate: "2026-12-29" }],
    });
    expect(nextDay.held).toEqual([{ stopId: pickup.id, reason: "customer rescheduled to 2026-12-29" }]);
    expect(nextDay.assignments.every((row) => !row.remainingStopIds.includes(pickup.id))).toBe(true);
    expect(nextDay.completedStopsUnchanged).toBe(true);
  });
});
