import { describe, expect, it } from "vitest";
import {
  applyServiceModel,
  etaErrorReport,
  fixtureEtaObservations,
  learnEtaModel,
  serviceMinutesFor,
} from "./eta.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { optimizeRoute } from "./optimize.ts";
import { scorePlan } from "./metrics.ts";
import { STABLE_ETA_MIN } from "./reoptimize.ts";

describe("ETA learning", () => {
  it("learns service time and drive factor from labeled fixture observations", () => {
    const observations = fixtureEtaObservations();
    const model = learnEtaModel(observations);
    expect(model.source).toBe("fixture");
    expect(model.sampleCount).toBe(3);
    const pickup = model.cells.find((cell) => cell.kind === "laundry_pickup" && cell.zip === "92614");
    expect(pickup?.serviceMin).toBe(6);
    expect(pickup?.driveFactor).toBeCloseTo(1.15, 2);
    const report = etaErrorReport(observations, "Fixture observations, not hosted completed stops.");
    expect(report.samples).toBe(3);
    expect(report.meanAbsErrorMin).toBe(4);
    expect(report.byDay).toHaveLength(2);
    expect(report.gap).toContain("Fixture");
  });

  it("keeps the default clock when no completed stops exist", () => {
    const model = learnEtaModel([]);
    expect(model.source).toBe("default");
    expect(model.sampleCount).toBe(0);
    const report = etaErrorReport([], "No hosted completed stops were readable.");
    expect(report.meanAbsErrorMin).toBeNull();
    expect(report.gap).toContain("No hosted");
  });

  it("applies a learned service time to a matching stop", () => {
    const model = learnEtaModel(fixtureEtaObservations());
    const stop = { id: "x", kind: "laundry_pickup" as const, lat: 33.68, lng: -117.84, units: 1, zip: "92614", windowStartMin: 12 * 60 };
    expect(serviceMinutesFor(stop, model, 12 * 60)).toBe(6);
    expect(applyServiceModel([stop], model)[0]?.serviceMinutes).toBe(6);
  });

  it("clears the 95% on-time target on the golden OC fixture", () => {
    const day = ocPilotDay();
    const plan = optimizeRoute({ depot: PILOT_DEPOT, stops: day.stops, vehicle: PILOT_VEHICLE, serviceDate: day.serviceDate });
    const score = scorePlan(plan, day.stops);
    expect(score.onTimePct).toBeGreaterThan(95);
    expect(score.untimedStops).toBe(0);
    expect(plan.lateStops).toBe(0);
    expect(plan.lateWindows).toEqual([]);
    expect(plan.feasible).toBe(true);
    const lateReturn = plan.sequence.find((stop) => stop.id === "ret-92602");
    expect(lateReturn?.lateMin).toBe(0);
    expect(lateReturn?.etaMin).toBeLessThan(12 * 60);
  });

  it("keeps the 2-minute Drive ETA hold", () => {
    expect(STABLE_ETA_MIN).toBe(2);
  });
});
