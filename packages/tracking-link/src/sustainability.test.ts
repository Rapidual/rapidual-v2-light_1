import { describe, expect, it } from "vitest";
import { sustainabilitySummary } from "./sustainability.ts";

describe("real-data sustainability", () => {
  it("says coming soon when WashHQ telemetry is missing", () => {
    expect(
      sustainabilitySummary({
        washHqTelemetryPresent: false,
        washHqConfirmed: true,
        telemetryEnabled: true,
        depotPlaceholder: false,
        milesSaved: 4.2,
        co2Kg: 1.1,
      }),
    ).toEqual({ status: "coming_soon", milesSaved: null, co2Kg: null, label: "Coming soon" });
  });

  it("says coming soon while the depot is a placeholder or the switch is off", () => {
    expect(
      sustainabilitySummary({
        washHqTelemetryPresent: true,
        washHqConfirmed: false,
        telemetryEnabled: true,
        depotPlaceholder: true,
        milesSaved: 4.2,
        co2Kg: 1.1,
      }).status,
    ).toBe("coming_soon");
    expect(
      sustainabilitySummary({
        washHqTelemetryPresent: true,
        washHqConfirmed: true,
        telemetryEnabled: false,
        depotPlaceholder: false,
        milesSaved: 4.2,
        co2Kg: 1.1,
      }).milesSaved,
    ).toBeNull();
  });

  it("publishes measured miles and CO2 only when every real-data gate is open", () => {
    expect(
      sustainabilitySummary({
        washHqTelemetryPresent: true,
        washHqConfirmed: true,
        telemetryEnabled: true,
        depotPlaceholder: false,
        milesSaved: 3.5,
        co2Kg: 1.4,
      }),
    ).toEqual({ status: "ready", milesSaved: 3.5, co2Kg: 1.4, label: "3.5 miles · 1.4 kg CO₂" });
  });
});
