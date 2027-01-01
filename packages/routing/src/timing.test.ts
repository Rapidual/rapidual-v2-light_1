import { describe, expect, it } from "vitest";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { optimizeRoute } from "./optimize.ts";

describe("routing timing", () => {
  it("plans the OC fixture day within a loose local ceiling", () => {
    const day = ocPilotDay();
    const started = performance.now();
    const plan = optimizeRoute({
      depot: PILOT_DEPOT,
      stops: day.stops,
      vehicle: PILOT_VEHICLE,
      serviceDate: day.serviceDate,
    });
    const elapsedMs = performance.now() - started;
    expect(plan.sequence.length).toBeGreaterThan(20);
    expect(elapsedMs).toBeLessThan(5000);
  });
});
