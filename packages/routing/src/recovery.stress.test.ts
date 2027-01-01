import { describe, expect, it } from "vitest";
import {
  OC_PILOT_10X_MIN_DRIVERS,
  OC_PILOT_10X_MIN_STOPS,
  OC_PILOT_10X_ON_TIME_PCT,
  OC_PILOT_10X_SOLVER_BUDGET_MS,
  ROUTING_RECOVERY_DEFAULT_ENABLED,
} from "./constants.ts";
import { ocPilot10xDay } from "./fixtures/ocPilot10x.ts";
import { recoverDisruptions, runOcPilot10xStress } from "./recovery.ts";
import { PILOT_DEPOT } from "./fixtures/ocPilot.ts";

describe("10x Orange County stress suite", () => {
  it("builds at least 500 stops and 20 drivers across the pilot ZIPs", () => {
    const day = ocPilot10xDay();
    expect(day.stops.length).toBeGreaterThanOrEqual(OC_PILOT_10X_MIN_STOPS);
    expect(day.drivers.length).toBeGreaterThanOrEqual(OC_PILOT_10X_MIN_DRIVERS);
    expect(new Set(day.stops.map((stop) => stop.zip)).size).toBe(21);
    expect(day.stops.length).toBe(525);
    expect(day.drivers.length).toBe(21);
  });

  it("plans and recovers the 10x day inside the solver budget at >=95% on time", () => {
    const report = runOcPilot10xStress();
    expect(report.stops).toBeGreaterThanOrEqual(500);
    expect(report.drivers).toBeGreaterThanOrEqual(20);
    expect(report.loadOnTimePct).toBeGreaterThanOrEqual(OC_PILOT_10X_ON_TIME_PCT);
    expect(report.chaosOnTimePct).toBeGreaterThanOrEqual(OC_PILOT_10X_ON_TIME_PCT);
    expect(report.loadMs).toBeLessThanOrEqual(OC_PILOT_10X_SOLVER_BUDGET_MS);
    expect(report.chaosMs).toBeLessThanOrEqual(OC_PILOT_10X_SOLVER_BUDGET_MS);
    expect(report.completedStopsUnchanged).toBe(true);
    expect(report.offersCreated).toBe(false);
    expect(report.recoveryEnabledByDefault).toBe(false);
    expect(ROUTING_RECOVERY_DEFAULT_ENABLED).toBe(false);
    expect(report.passed).toBe(true);
  }, 60_000);

  it("does not recover the 10x day while the switch is off", () => {
    const day = ocPilot10xDay();
    const result = recoverDisruptions({
      serviceDate: day.serviceDate,
      depot: PILOT_DEPOT,
      nowMin: 10 * 60,
      stops: day.stops.map((stop) => ({ ...stop, assignedDriverId: day.drivers[0]!.driverId })),
      drivers: day.drivers,
      disruptions: [{ kind: "driver_offline", driverId: day.drivers[0]!.driverId }],
    });
    expect(result.enabled).toBe(false);
    expect(result.recovered).toBe(false);
    expect(result.movedStopIds).toEqual([]);
    expect(result.offers_created).toBe(false);
  });
});
