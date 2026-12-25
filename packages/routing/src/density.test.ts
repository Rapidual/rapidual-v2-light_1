import { describe, expect, it } from "vitest";
import {
  DENSITY_DEFAULT_WINDOW_MIN,
  DENSITY_MAX_DISCOUNT_CENTS,
  DENSITY_MIN_MARGIN_CENTS,
  DENSITY_WINDOW_MAX,
  DENSITY_WINDOW_MIN,
  ROUTING_DENSITY_DEFAULT_ENABLED,
} from "./constants.ts";
import {
  densityDemandFromDay,
  densityDriversFromDay,
  ocDensityBenchmark,
  quoteDensityWindow,
  routingDensityEnabled,
  routingDensityEnvOn,
  routingDensitySettingOn,
  sliceDensityWindows,
  zipDensitySnapshot,
} from "./density.ts";
import { ocDensityDay } from "./fixtures/ocDensityDay.ts";
import { ZIP_POINTS } from "./fixtures/ocPilot.ts";

describe("density switch", () => {
  it("defaults off when the setting is missing and the env switch is unset", () => {
    expect(ROUTING_DENSITY_DEFAULT_ENABLED).toBe(false);
    expect(routingDensitySettingOn(null)).toBe(false);
    expect(routingDensitySettingOn({})).toBe(false);
    expect(routingDensitySettingOn({ enabled: false })).toBe(false);
    expect(routingDensityEnvOn(undefined)).toBe(false);
    expect(routingDensityEnvOn("")).toBe(false);
    expect(routingDensityEnvOn("0")).toBe(false);
    expect(routingDensityEnabled(null, undefined)).toBe(false);
    expect(routingDensityEnabled({ enabled: false }, "false")).toBe(false);
  });

  it("turns on only for an explicit setting or env value", () => {
    expect(routingDensitySettingOn({ enabled: true })).toBe(true);
    expect(routingDensityEnvOn("1")).toBe(true);
    expect(routingDensityEnvOn("true")).toBe(true);
    expect(routingDensityEnabled({ enabled: true }, undefined)).toBe(true);
    expect(routingDensityEnabled(null, "1")).toBe(true);
  });
});

describe("density windows", () => {
  it("slices 15, 20, and 30 minute windows and clamps outside that range", () => {
    expect(sliceDensityWindows(8 * 60, 9 * 60, 15)).toHaveLength(4);
    expect(sliceDensityWindows(8 * 60, 9 * 60, 20)).toHaveLength(3);
    expect(sliceDensityWindows(8 * 60, 9 * 60, 30)).toHaveLength(2);
    expect(sliceDensityWindows(8 * 60, 9 * 60, 10)[0]?.endMin).toBe(8 * 60 + DENSITY_WINDOW_MIN);
    expect(sliceDensityWindows(8 * 60, 9 * 60, 45)[0]?.endMin).toBe(8 * 60 + DENSITY_WINDOW_MAX);
    expect(sliceDensityWindows(8 * 60, 9 * 60)[0]?.endMin).toBe(8 * 60 + DENSITY_DEFAULT_WINDOW_MIN);
  });
});

describe("ZIP supply and demand pressure", () => {
  it("counts real nearby drivers and open laundry plus retail in each window", () => {
    const day = ocDensityDay();
    const snapshot = zipDensitySnapshot({
      serviceDate: day.serviceDate,
      nowMin: 8 * 60,
      drivers: densityDriversFromDay(day, day.committed),
      demand: densityDemandFromDay(day),
    });
    const irvineMorning = snapshot.cells.find((cell) => cell.zip === "92612" && cell.startMin === 8 * 60 + 20);
    const irvineAfternoon = snapshot.cells.find((cell) => cell.zip === "92612" && cell.startMin === 15 * 60);
    expect(irvineMorning?.nearbyDriverIds).toEqual(["drv-oc-density"]);
    expect(irvineMorning?.supplyDrivers).toBe(1);
    expect((irvineMorning?.openLaundry ?? 0) + (irvineMorning?.openRetail ?? 0)).toBeGreaterThan(0);
    expect(irvineAfternoon?.nearbyDriverIds ?? []).toEqual([]);
    expect(snapshot.cells.every((cell) => cell.nearbyDriverIds.every((id) => id === "drv-oc-density"))).toBe(true);
  });
});

describe("density quote", () => {
  it("returns disabled and empty when the switch is off, and never creates offers", () => {
    const quote = quoteDensityWindow({
      enabled: false,
      serviceDate: "2026-12-28",
      nowMin: 8 * 60,
      zip: "92612",
    });
    expect(quote.enabled).toBe(false);
    expect(quote.windows).toEqual([]);
    expect(quote.recommendation).toBeNull();
    expect(quote.offersCreated).toBe(false);
    expect(quote.persisted).toBe(false);
  });

  it("recommends a green Irvine window and bounds any discount by Prop 22 margin", () => {
    const day = ocDensityDay();
    const incoming = day.incoming.find((row) => row.stop.id === "in-92614");
    expect(incoming).toBeTruthy();
    const quote = quoteDensityWindow({
      enabled: true,
      serviceDate: day.serviceDate,
      nowMin: 8 * 60,
      zip: "92614",
      lat: ZIP_POINTS["92614"]!.lat,
      lng: ZIP_POINTS["92614"]!.lng,
      kind: "laundry",
      bags: 2,
      revenueCents: incoming!.revenueCents,
      requestedStartMin: incoming!.requestedStartMin,
      requestedEndMin: incoming!.requestedEndMin,
      drivers: densityDriversFromDay(day, day.committed),
      routes: [{
        driverId: "drv-oc-density",
        plan: densityDriversFromDay(day, day.committed)[0]!.plan!,
        stops: day.committed,
        vehicle: day.vehicle,
        depot: day.depot,
        serviceDate: day.serviceDate,
      }],
      demand: densityDemandFromDay(day),
    });
    expect(quote.offersCreated).toBe(false);
    expect(quote.recommendation).toBeTruthy();
    expect(quote.recommendation!.startMin).toBeLessThan(11 * 60);
    expect(quote.recommendation!.nearbyDriverIds).toEqual(["drv-oc-density"]);
    expect(quote.recommendation!.discountCents).toBeLessThanOrEqual(DENSITY_MAX_DISCOUNT_CENTS);
    const green = quote.windows.filter((row) => row.color === "green");
    expect(green.length).toBeGreaterThan(0);
    for (const row of quote.windows) {
      expect(row.nudge.discountCents).toBeLessThanOrEqual(DENSITY_MAX_DISCOUNT_CENTS);
      if (row.marginBeforeWashCents != null && row.nudge.discountCents > 0) {
        expect(row.marginBeforeWashCents - row.nudge.discountCents).toBeGreaterThanOrEqual(DENSITY_MIN_MARGIN_CENTS);
      }
      expect(row.nearbyDriverIds.every((id) => id === "drv-oc-density")).toBe(true);
    }
  });

  it("applies a surge guardrail with no discount when no real driver is nearby", () => {
    const quote = quoteDensityWindow({
      enabled: true,
      serviceDate: "2026-12-28",
      nowMin: 8 * 60,
      zip: "92649",
      kind: "laundry",
      revenueCents: 1300,
      requestedStartMin: 8 * 60 + 20,
      requestedEndMin: 8 * 60 + 40,
      drivers: [],
      demand: [
        { id: "d1", zip: "92649", kind: "laundry", windowStartMin: 8 * 60 + 20, windowEndMin: 8 * 60 + 40 },
        { id: "d2", zip: "92649", kind: "retail", windowStartMin: 8 * 60 + 20, windowEndMin: 8 * 60 + 40 },
      ],
    });
    expect(quote.offersCreated).toBe(false);
    expect(quote.windows.every((row) => row.nearbyDriverIds.length === 0)).toBe(true);
    expect(quote.windows.every((row) => row.nudge.discountCents === 0)).toBe(true);
    expect(quote.recommendation?.discountCents ?? 0).toBe(0);
    expect(["surge_guard", "keep", "nudge"]).toContain(quote.recommendation?.nudge);
  });

  it("refuses a closed date and still creates no offer", () => {
    const quote = quoteDensityWindow({
      enabled: true,
      serviceDate: "2026-12-25",
      nowMin: 8 * 60,
      zip: "92612",
    });
    expect(quote.reason).toBe("closed date");
    expect(quote.windows).toEqual([]);
    expect(quote.offersCreated).toBe(false);
  });
});

describe("density nudge simulation", () => {
  it("reduces miles per order and improves contribution margin per stop", () => {
    const started = Date.now();
    const report = ocDensityBenchmark();
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(8_000);
    expect(report.offersCreated).toBe(false);
    expect(report.nudgesApplied).toBeGreaterThan(0);
    expect(report.baseline.feasible).toBe(true);
    expect(report.nudged.feasible).toBe(true);
    expect(report.nudged.milesPerOrder).toBeLessThan(report.baseline.milesPerOrder);
    expect(report.nudged.milesPerStop).toBeLessThan(report.baseline.milesPerStop);
    expect(report.nudged.marginPerStopCents).toBeGreaterThan(report.baseline.marginPerStopCents);
    expect(report.milesPerOrderSaved).toBeGreaterThan(0);
    expect(report.marginPerStopGainCents).toBeGreaterThan(0);
    expect(report.discountsCents).toBeGreaterThanOrEqual(0);
    expect(report.nudged.marginBeforeWashCents).toBeGreaterThan(report.baseline.marginBeforeWashCents);
  });
});
