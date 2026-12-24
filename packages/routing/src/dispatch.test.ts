import { describe, expect, it } from "vitest";
import { returnDate } from "./calendar.ts";
import { dispatchDay } from "./dispatch.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import type { RoutingStop } from "./types.ts";

const drivers = ["drv-a", "drv-b", "drv-c"].map((driverId) => ({ driverId, vehicle: PILOT_VEHICLE }));

describe("dispatchDay", () => {
  it("balances the OC fixture across three drivers and keeps store orders together", () => {
    const day = ocPilotDay();
    const result = dispatchDay({
      serviceDate: day.serviceDate,
      depot: PILOT_DEPOT,
      stops: day.stops,
      drivers,
    });
    expect(result.assignments).toHaveLength(3);
    expect(result.stopSpread).toBeLessThanOrEqual(2);
    expect(result.intakeUsed).toBeLessThanOrEqual(result.intakeBags);
    const owner = new Map<string, string>();
    for (const row of result.assignments) {
      for (const id of row.stopIds) owner.set(id, row.driverId);
    }
    for (const stop of day.stops) {
      if (stop.kind !== "retail_dropoff" || !stop.retailOrderId) continue;
      const store = day.stops.find((item) => item.kind === "retail_store_pickup" && item.retailOrderId === stop.retailOrderId);
      expect(owner.get(store!.id)).toBe(owner.get(stop.id));
    }
    expect(result.assignments.every((row) => row.plan.sequence.length > 0)).toBe(true);
  });

  it("holds a Friday pickup return until Monday", () => {
    expect(returnDate("2026-12-18")).toBe("2026-12-21");
    const fridayReturn: RoutingStop = {
      id: "ret-fri",
      kind: "laundry_return",
      lat: 33.68,
      lng: -117.83,
      units: 2,
      orderId: "ord-fri",
      pickupDate: "2026-12-18",
      windowEndMin: 12 * 60,
    };
    const friday = dispatchDay({
      serviceDate: "2026-12-18",
      depot: PILOT_DEPOT,
      stops: [fridayReturn],
      drivers: drivers.slice(0, 1),
    });
    expect(friday.held).toEqual([{ stopId: "ret-fri", reason: "wash turnaround, returns 2026-12-21" }]);
    const monday = dispatchDay({
      serviceDate: "2026-12-21",
      depot: PILOT_DEPOT,
      stops: [fridayReturn],
      drivers: drivers.slice(0, 1),
    });
    expect(monday.held).toEqual([]);
    expect(monday.assignments[0]?.stopIds).toEqual(["ret-fri"]);
  });

  it("holds pickups that would pass WashHQ intake", () => {
    const stops: RoutingStop[] = [1, 2, 3].map((n) => ({
      id: `pu-${n}`,
      kind: "laundry_pickup",
      lat: 33.68,
      lng: -117.84,
      units: 3,
      orderId: `o-${n}`,
    }));
    const result = dispatchDay({
      serviceDate: "2026-12-28",
      depot: PILOT_DEPOT,
      stops,
      drivers: drivers.slice(0, 2),
      intakeBags: 6,
    });
    expect(result.intakeUsed).toBe(6);
    expect(result.held).toHaveLength(1);
    expect(result.held[0]?.reason).toBe("WashHQ intake");
  });

  it("assigns nothing on Christmas", () => {
    const day = ocPilotDay();
    const result = dispatchDay({
      serviceDate: "2026-12-25",
      depot: PILOT_DEPOT,
      stops: day.stops,
      drivers,
    });
    expect(result.assignments).toEqual([]);
    expect(result.held).toHaveLength(day.stops.length);
    expect(result.feasible).toBe(false);
  });
});
