import { describe, expect, it } from "vitest";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE, ZIP_POINTS } from "./fixtures/ocPilot.ts";
import { co2Kg, metersToMiles, milesSaved } from "./metrics.ts";
import { routeSustainability } from "./sustainability.ts";
import type { RoutingStop } from "./types.ts";

describe("route sustainability", () => {
  it("labels every OC fixture sustainability number as fixture and hides customer figures", () => {
    const day = ocPilotDay();
    const report = routeSustainability({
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
    expect(report?.laundryOnlyMeters).toBe(155777);
    expect(report?.retailOnlyMeters).toBe(67449);
    expect(report?.combinedMiles).toBe(124.86);
    expect(report?.laundryOnlyMiles).toBe(96.8);
    expect(report?.retailOnlyMiles).toBe(41.91);
    expect(report?.milesSaved).toBe(13.85);
    expect(report?.co2Kg).toBe(5.54);
    const expectedSaved = Number(milesSaved(
      report!.laundryOnlyMeters,
      report!.retailOnlyMeters,
      report!.combinedMeters,
    ).toFixed(2));
    expect(report?.milesSaved).toBe(expectedSaved);
    expect(report?.co2Kg).toBe(Number(co2Kg(expectedSaved).toFixed(2)));
    expect(report?.combinedMiles).toBe(Number(metersToMiles(report!.combinedMeters).toFixed(2)));
  });

  it("does not invent miles when a route has no stops", () => {
    expect(routeSustainability({
      serviceDate: "2026-12-29",
      stops: [],
      depot: PILOT_DEPOT,
      vehicle: PILOT_VEHICLE,
      placeholder: true,
    })).toBeNull();
  });

  it("keeps customer figures unpublished while the placeholder is set", () => {
    const here = ZIP_POINTS["92614"]!;
    const stops: RoutingStop[] = [
      { id: "pu", kind: "laundry_pickup", lat: here.lat, lng: here.lng, units: 1, orderId: "o1", windowEndMin: 18 * 60 },
    ];
    const hidden = routeSustainability({
      driverId: "drv",
      serviceDate: "2026-12-29",
      stops,
      depot: PILOT_DEPOT,
      vehicle: PILOT_VEHICLE,
      placeholder: true,
    });
    const shown = routeSustainability({
      driverId: "drv",
      serviceDate: "2026-12-29",
      stops,
      depot: PILOT_DEPOT,
      vehicle: PILOT_VEHICLE,
      placeholder: false,
    });
    expect(hidden?.fixture).toBe(false);
    expect(hidden?.retailOnlyMeters).toBe(0);
    expect(hidden?.customerMetrics).toBe("coming_soon");
    expect(hidden?.customerMilesSaved).toBeNull();
    expect(shown?.customerMetrics).toBe("ready");
    expect(shown?.customerMilesSaved).toBe(shown?.milesSaved);
    expect(shown?.customerCo2Kg).toBe(shown?.co2Kg);
  });
});
