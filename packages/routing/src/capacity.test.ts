import { describe, expect, it } from "vitest";
import {
  capacityMode,
  expandVolume,
  simulateCapacity,
  simulateOcPilotVolume,
  STORED_PICKUP_WINDOWS,
  volumeFromStops,
  windowContainingHour,
} from "./capacity.ts";
import { ocPilotVolume } from "./fixtures/ocVolume.ts";
import { ZIP_POINTS } from "./fixtures/ocPilot.ts";

describe("capacity volume", () => {
  it("maps an hour onto the stored pickup window that contains it", () => {
    expect(windowContainingHour(9, STORED_PICKUP_WINDOWS)).toEqual({ startMin: 8 * 60, endMin: 11 * 60 });
    expect(windowContainingHour(11, STORED_PICKUP_WINDOWS)).toEqual({ startMin: 11 * 60, endMin: 14 * 60 });
    expect(windowContainingHour(18, STORED_PICKUP_WINDOWS)).toBeNull();
  });

  it("refuses a ZIP that has no fixture point", () => {
    const result = simulateCapacity({
      serviceDate: "2026-12-28",
      volume: [{ zip: "90210", hour: 9, laundryPickups: 1 }],
      source: "supplied",
    });
    expect(result.driversNeeded).toBeNull();
    expect(result.gap).toBe("unknown ZIP 90210");
    expect(result.hoursNeeded).toBeNull();
    expect(result.onTimePct).toBeNull();
  });

  it("leaves a pickup untimed when its hour is in no stored window", () => {
    const stops = expandVolume(
      [{ zip: "92612", hour: 18, laundryPickups: 1, laundryReturns: 0, retailOrders: 0 }],
      STORED_PICKUP_WINDOWS,
    );
    expect(stops).toHaveLength(1);
    expect(stops[0]?.windowStartMin).toBeUndefined();
    expect(stops[0]?.lat).toBe(ZIP_POINTS["92612"]?.lat);
    const result = simulateCapacity({
      serviceDate: "2026-12-28",
      volume: [{ zip: "92612", hour: 18, laundry_pickups: 1 }],
      source: "supplied",
    });
    expect(result.feasible).toBe(true);
    expect(result.onTimePct).toBeNull();
    expect(result.untimedStops).toBe(1);
    expect(result.driversNeeded).toBe(1);
  });

  it("uses one bag per laundry order when bags are omitted", () => {
    const stops = expandVolume(
      [{ zip: "92612", hour: 9, laundryPickups: 2, laundryReturns: 0, retailOrders: 0 }],
      STORED_PICKUP_WINDOWS,
    );
    expect(stops.map((stop) => stop.units)).toEqual([1, 1]);
  });

  it("needs more drivers when volume fills the shift", () => {
    const light = simulateCapacity({
      serviceDate: "2026-12-28",
      volume: [{ zip: "92612", hour: 9, laundryPickups: 2, laundryBags: 2 }],
      vehicle: { bags: 40, parcels: 16, shiftStartMin: 8 * 60, shiftEndMin: 18 * 60 },
      source: "supplied",
    });
    const heavy = simulateCapacity({
      serviceDate: "2026-12-28",
      volume: [
        { zip: "92612", hour: 9, laundryPickups: 10, laundryBags: 10 },
        { zip: "92646", hour: 9, laundryPickups: 10, laundryBags: 10 },
        { zip: "92660", hour: 9, laundryPickups: 10, laundryBags: 10 },
      ],
      vehicle: { bags: 40, parcels: 16, shiftStartMin: 8 * 60, shiftEndMin: 11 * 60 },
      source: "supplied",
    });
    expect(light.feasible).toBe(true);
    expect(light.driversNeeded).toBe(1);
    expect(heavy.feasible).toBe(true);
    expect(heavy.driversNeeded).toBeGreaterThan(light.driversNeeded!);
    expect(heavy.hoursNeeded).toBeGreaterThan(light.hoursNeeded!);
  });

  it("reports a closed date without inventing a driver count", () => {
    const result = simulateCapacity({
      serviceDate: "2026-12-25",
      volume: [{ zip: "92612", hour: 9, laundryPickups: 1 }],
      source: "supplied",
    });
    expect(result.driversNeeded).toBeNull();
    expect(result.hoursNeeded).toBeNull();
    expect(result.onTimePct).toBeNull();
    expect(result.gap).toBe("closed date");
  });

  it("reports WashHQ intake without adding drivers", () => {
    const result = simulateCapacity({
      serviceDate: "2026-12-28",
      volume: [{ zip: "92612", hour: 9, laundryPickups: 10, laundryBags: 90 }],
      source: "supplied",
    });
    expect(result.driversNeeded).toBeNull();
    expect(result.gap).toBe("WashHQ intake");
    expect(result.intakeUsed).toBe(90);
  });

  it("sizes the OC volume fixture and keeps the result labeled fixture", () => {
    const first = simulateOcPilotVolume();
    const second = simulateOcPilotVolume();
    expect(first).toEqual(second);
    expect(first.fixture).toBe(true);
    expect(first.source).toBe("fixture");
    expect(first.placement).toBe("fixture_zip");
    expect(first.matrixSource).toBe("fallback");
    expect(first.feasible).toBe(true);
    expect(first.gap).toBeNull();
    expect(first.driversNeeded).toBe(1);
    expect(first.hoursNeeded).toBe(6.455);
    expect(first.scheduledHours).toBe(10);
    expect(first.onTimePct).toBe(100);
    expect(first.onTimeStops).toBe(5);
    expect(first.lateStops).toBe(0);
    expect(first.untimedStops).toBe(5);
    expect(first.volume).toEqual(ocPilotVolume());
    expect(first.orders).toBe(9);
    expect(first.stops).toBe(10);
  });

  it("aggregates hosted stops by ZIP and hour and skips a stop with no ZIP", () => {
    const volume = volumeFromStops([
      {
        id: "pu",
        kind: "laundry_pickup",
        lat: 33.65,
        lng: -117.83,
        units: 2,
        orderId: "o1",
        zip: "92612",
        windowStartMin: 11 * 60,
        windowEndMin: 14 * 60,
      },
      {
        id: "miss",
        kind: "laundry_pickup",
        lat: 33.65,
        lng: -117.83,
        units: 1,
        orderId: "o2",
        windowStartMin: 11 * 60,
      },
    ]);
    expect(volume).toEqual([
      { zip: "92612", hour: 11, laundryPickups: 1, laundryReturns: 0, retailOrders: 0, laundryBags: 2, retailParcels: 0 },
    ]);
  });

  it("returns a hosted gap instead of fixture numbers", () => {
    const result = simulateCapacity({
      serviceDate: "2026-12-28",
      stops: [],
      source: "hosted",
    });
    expect(result.fixture).toBe(false);
    expect(result.driversNeeded).toBeNull();
    expect(result.gap).toBe("No hosted orders for this service date.");
  });

  it("chooses fixture, hosted, or supplied mode from the request", () => {
    expect(capacityMode({})).toEqual({ mode: "fixture" });
    expect(capacityMode({ fixture: "oc-pilot-volume" })).toEqual({ mode: "fixture" });
    expect(capacityMode({ service_date: "2026-12-28" })).toEqual({ mode: "hosted", serviceDate: "2026-12-28" });
    expect(capacityMode({ service_date: "2026-12-28", volume: [{ zip: "92612" }] })).toEqual({
      mode: "supplied",
      serviceDate: "2026-12-28",
    });
    expect(capacityMode({ volume: [{ zip: "92612" }] })).toEqual({ mode: "error", error: "service_date required" });
    expect(capacityMode({ fixture: "other" })).toEqual({ mode: "error", error: "unknown fixture" });
  });
});
