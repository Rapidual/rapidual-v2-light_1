import { describe, expect, it } from "vitest";
import { scoreCombinedRoutes } from "./routes.ts";
import type { RouteDayFacts, SustainabilityFacts } from "./types.ts";

const DAYS: RouteDayFacts[] = [
  { driverKey: "a", serviceDate: "2026-12-28", laundryStops: 4, retailStops: 2, completedDrops: 6, shiftSeconds: 4 * 3600 },
  { driverKey: "b", serviceDate: "2026-12-28", laundryStops: 5, retailStops: 0, completedDrops: 5, shiftSeconds: 5 * 3600 },
];

const PLACEHOLDER: SustainabilityFacts = {
  washhqConfirmed: false,
  washhqLat: 33.6846,
  washhqLng: -117.851,
  telemetryPresent: true,
  matrixSource: "mapbox",
  depotPlaceholder: true,
  milesSaved: 12.4,
  co2Kg: 4.96,
};

describe("combined-route CO2 guardrails", () => {
  it("measures combined-route share and drops per driver-hour from hosted stops", () => {
    const report = scoreCombinedRoutes(DAYS, PLACEHOLDER);
    expect(report.combinedDriverDays).toBe(1);
    expect(report.soloDriverDays).toBe(1);
    expect(report.combinedRouteShare).toBe(0.5);
    expect(report.dropsPerDriverHour).toBe(Number((11 / 9).toFixed(4)));
  });

  it("returns coming_soon and null CO2 while WashHQ is the placeholder", () => {
    const report = scoreCombinedRoutes(DAYS, PLACEHOLDER);
    expect(report.co2Status).toBe("coming_soon");
    expect(report.milesSaved).toBeNull();
    expect(report.co2GramsSaved).toBeNull();
    expect(report.missingInputs).toContain("washhq_origin");
  });

  it("returns coming_soon when origin coordinates are missing", () => {
    const report = scoreCombinedRoutes(DAYS, {
      ...PLACEHOLDER,
      washhqConfirmed: true,
      depotPlaceholder: false,
      washhqLat: null,
      washhqLng: null,
    });
    expect(report.co2Status).toBe("coming_soon");
    expect(report.co2GramsSaved).toBeNull();
  });

  it("refuses fallback-matrix miles even after WashHQ is confirmed", () => {
    const report = scoreCombinedRoutes(DAYS, {
      washhqConfirmed: true,
      washhqLat: 33.67,
      washhqLng: -117.82,
      telemetryPresent: true,
      matrixSource: "fallback",
      depotPlaceholder: false,
      milesSaved: 8,
      co2Kg: 3.2,
    });
    expect(report.co2Status).toBe("coming_soon");
    expect(report.milesSaved).toBeNull();
    expect(report.missingInputs).toContain("route_telemetry");
  });

  it("publishes real Mapbox miles and CO2 grams only after WashHQ is confirmed", () => {
    const report = scoreCombinedRoutes(DAYS, {
      washhqConfirmed: true,
      washhqLat: 33.67,
      washhqLng: -117.82,
      telemetryPresent: true,
      matrixSource: "mapbox",
      depotPlaceholder: false,
      milesSaved: 8,
      co2Kg: 3.2,
    });
    expect(report.co2Status).toBe("ready");
    expect(report.milesSaved).toBe(8);
    expect(report.co2GramsSaved).toBe(3200);
  });

  it("does not invent drop density when shift hours are missing", () => {
    const report = scoreCombinedRoutes(
      [{ driverKey: "a", serviceDate: "2026-12-28", laundryStops: 2, retailStops: 1, completedDrops: 3, shiftSeconds: null }],
      PLACEHOLDER,
    );
    expect(report.dropsPerDriverHour).toBeNull();
    expect(report.missingInputs).toContain("driver_shift_hours");
  });
});
