import { describe, expect, it } from "vitest";
import { returnDate } from "./calendar.ts";
import { dispatchDay } from "./dispatch.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { pickupsFromStops, modelWashThroughput, returnWindowBounds, throughputBenchmark } from "./throughput.ts";

describe("WashHQ throughput", () => {
  it("defaults the plant to 80 bags a day and keeps the switch off", () => {
    const plan = modelWashThroughput({
      serviceDate: "2026-12-28",
      pickups: [{ id: "a", pickupDate: "2026-12-28", bags: 16, orderId: "oa" }],
    });
    expect(plan.settings.enabled).toBe(false);
    expect(plan.day.dailyProcessBags).toBe(80);
    expect(plan.pacedIntakeBags).toBe(80);
    expect(plan.day.queueStartBags).toBe(0);
    expect(plan.returnWindows[0]).toMatchObject({
      dueBackDate: "2026-12-29",
      windowStartMin: 8 * 60,
      windowEndMin: 18 * 60,
      mode: "scheduled",
    });
  });

  it("returns a Friday intake on Saturday inside the scheduled window", () => {
    expect(returnDate("2026-12-18")).toBe("2026-12-19");
    const plan = modelWashThroughput({
      serviceDate: "2026-12-18",
      pickups: [{ id: "fri", pickupDate: "2026-12-18", bags: 8, orderId: "fri" }],
    });
    expect(plan.returnWindows[0]?.dueBackDate).toBe("2026-12-19");
    expect(plan.returnWindows[0]?.windowEndMin).toBe(18 * 60);
  });

  it("uses the on-demand 8 AM–8 PM return window when asked", () => {
    expect(returnWindowBounds("on_demand")).toEqual({ startMin: 8 * 60, endMin: 20 * 60 });
    const plan = modelWashThroughput({
      serviceDate: "2026-12-28",
      pickups: [{ id: "od", pickupDate: "2026-12-28", bags: 2, orderId: "od" }],
      mode: "on_demand",
    });
    expect(plan.returnWindows[0]?.windowEndMin).toBe(20 * 60);
  });

  it("paces pickups to remaining wash capacity after the queue", () => {
    const plan = modelWashThroughput({
      serviceDate: "2026-12-28",
      pickups: [
        { id: "a", pickupDate: "2026-12-28", bags: 40, orderId: "oa" },
        { id: "b", pickupDate: "2026-12-28", bags: 40, orderId: "ob" },
      ],
      queueBags: 20,
      settings: { enabled: true },
    });
    expect(plan.pacedIntakeBags).toBe(60);
    expect(plan.day.admittedBags).toBe(80);
    expect(plan.day.queueEndBags).toBe(20);
  });

  it("slips the return window when fold is the bottleneck and the queue cannot finish", () => {
    const plan = modelWashThroughput({
      serviceDate: "2026-12-28",
      pickups: [{ id: "slow", pickupDate: "2026-12-28", bags: 10, orderId: "slow" }],
      queueBags: 0,
      settings: { enabled: true, foldBagsPerHour: 0.5, washBagsPerHour: 10, dryBagsPerHour: 10 },
    });
    expect(plan.day.dailyProcessBags).toBe(5);
    expect(plan.pacedIntakeBags).toBe(5);
    expect((plan.returnWindows[0]?.dueBackDate ?? "") > "2026-12-29").toBe(true);
    expect(plan.returnWindows[0]?.overflowDays).toBeGreaterThan(0);
  });

  it("holds extra pickups on dispatch when throughput pacing is applied", () => {
    const day = ocPilotDay();
    const pickups = pickupsFromStops(day.stops, day.serviceDate);
    const plan = modelWashThroughput({
      serviceDate: day.serviceDate,
      pickups,
      queueBags: 70,
      settings: { enabled: true },
    });
    expect(plan.pacedIntakeBags).toBe(10);
    const result = dispatchDay({
      serviceDate: day.serviceDate,
      depot: PILOT_DEPOT,
      stops: day.stops,
      drivers: [{ driverId: "drv-a", vehicle: PILOT_VEHICLE }],
      intakeBags: plan.pacedIntakeBags,
      returnReadyByOrder: plan.returnReadyByOrder,
    });
    expect(result.intakeUsed).toBeLessThanOrEqual(10);
    expect(result.held.some((row) => row.reason === "WashHQ intake")).toBe(true);
  });
});

describe("throughput benchmark", () => {
  it("reports OC fixture queue, pace, and two-hub miles", () => {
    const report = throughputBenchmark();
    expect(report.fixture).toBe(true);
    expect(report.twoHubMiles).toBeLessThan(report.singleHubMiles);
    expect(report.twoHubMilesSaved).toBeGreaterThan(0);
    expect(report.pacedIntakeBags).toBe(80);
    expect(report.ocPickupBags).toBe(14);
    expect(report.fridayReturnDate).toBe("2026-12-19");
  });
});
