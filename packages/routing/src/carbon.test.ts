import { describe, expect, it } from "vitest";
import { allocateSoloShare, carbonTelemetry } from "./carbon.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE, ZIP_POINTS } from "./fixtures/ocPilot.ts";
import { co2Kg, metersToMiles } from "./metrics.ts";
import type { RoutingStop } from "./types.ts";

describe("carbon telemetry", () => {
  it("labels every OC fixture carbon number as fixture and hides customer figures", () => {
    const day = ocPilotDay();
    const report = carbonTelemetry({
      serviceDate: day.serviceDate,
      stops: day.stops,
      depot: PILOT_DEPOT,
      vehicle: PILOT_VEHICLE,
      placeholder: true,
      fixture: true,
    });
    expect(report?.fixture).toBe(true);
    expect(report?.customerMetrics).toBe("coming_soon");
    expect(report?.customerMilesSaved).toBeNull();
    expect(report?.customerCo2Kg).toBeNull();
    expect(report?.combinedMeters).toBe(200942);
    expect(report?.soloMeters).toBe(502504);
    expect(report?.savedMeters).toBe(301562);
    expect(report?.combinedMiles).toBe(124.86);
    expect(report?.soloMiles).toBe(312.24);
    expect(report?.milesSaved).toBe(187.38);
    expect(report?.co2Kg).toBe(74.95);
    expect(report?.orders).toHaveLength(21);
    expect(report?.orders.reduce((sum, row) => sum + row.attributedMeters, 0)).toBe(report?.combinedMeters);
    expect(report?.orders.reduce((sum, row) => sum + row.savedMeters, 0)).toBe(report?.savedMeters);
    expect(report?.co2Kg).toBe(Number(co2Kg(report!.milesSaved).toFixed(2)));
    expect(report?.combinedMiles).toBe(Number(metersToMiles(report!.combinedMeters).toFixed(2)));
  });

  it("does not invent miles when a route has no stops", () => {
    expect(carbonTelemetry({
      serviceDate: "2026-12-29",
      stops: [],
      depot: PILOT_DEPOT,
      vehicle: PILOT_VEHICLE,
      placeholder: true,
    })).toBeNull();
  });

  it("keeps customer figures unpublished while the placeholder is set or the switch is off", () => {
    const here = ZIP_POINTS["92614"]!;
    const stops: RoutingStop[] = [
      { id: "pu", kind: "laundry_pickup", lat: here.lat, lng: here.lng, units: 1, orderId: "o1", windowEndMin: 18 * 60 },
    ];
    const hidden = carbonTelemetry({
      driverId: "drv",
      serviceDate: "2026-12-29",
      stops,
      depot: PILOT_DEPOT,
      vehicle: PILOT_VEHICLE,
      placeholder: true,
      enabled: true,
    });
    const gated = carbonTelemetry({
      driverId: "drv",
      serviceDate: "2026-12-29",
      stops,
      depot: PILOT_DEPOT,
      vehicle: PILOT_VEHICLE,
      placeholder: false,
      enabled: false,
    });
    const shown = carbonTelemetry({
      driverId: "drv",
      serviceDate: "2026-12-29",
      stops,
      depot: PILOT_DEPOT,
      vehicle: PILOT_VEHICLE,
      placeholder: false,
      enabled: true,
    });
    expect(hidden?.customerMetrics).toBe("coming_soon");
    expect(hidden?.customerMilesSaved).toBeNull();
    expect(gated?.customerMetrics).toBe("coming_soon");
    expect(gated?.customerMilesSaved).toBeNull();
    expect(shown?.customerMetrics).toBe("ready");
    expect(shown?.customerMilesSaved).toBe(shown?.milesSaved);
    expect(shown?.customerCo2Kg).toBe(shown?.co2Kg);
    expect(shown?.orders[0]?.savedMeters).toBe(0);
  });

  it("saves miles when two nearby orders share one co-routed trip", () => {
    const a = ZIP_POINTS["92612"]!;
    const b = ZIP_POINTS["92604"]!;
    const stops: RoutingStop[] = [
      { id: "a", kind: "laundry_pickup", lat: a.lat, lng: a.lng, units: 1, orderId: "oa", windowEndMin: 18 * 60 },
      { id: "b", kind: "laundry_pickup", lat: b.lat, lng: b.lng, units: 1, orderId: "ob", windowEndMin: 18 * 60 },
    ];
    const report = carbonTelemetry({
      serviceDate: "2026-12-29",
      stops,
      depot: PILOT_DEPOT,
      vehicle: PILOT_VEHICLE,
      placeholder: true,
    });
    expect(report?.soloMeters).toBeGreaterThan(report!.combinedMeters);
    expect(report?.milesSaved).toBeGreaterThan(0);
    expect(report?.orders).toHaveLength(2);
    for (const order of report!.orders) {
      expect(order.savedMeters).toBe(order.soloMeters - order.attributedMeters);
    }
  });

  it("allocates combined meters so the shares add back to the co-routed total", () => {
    const shares = allocateSoloShare(100, [
      { orderKey: "laundry:b", soloMeters: 30 },
      { orderKey: "laundry:a", soloMeters: 70 },
    ]);
    expect([...shares.values()].reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(shares.get("laundry:a")).toBe(70);
    expect(shares.get("laundry:b")).toBe(30);
  });
});
