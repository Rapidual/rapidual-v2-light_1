import { describe, expect, it } from "vitest";
import { isDrivingDay, returnDate } from "./calendar.ts";
import {
  NEWPORT_COAST_ROUTE_ID,
  NEWPORT_COAST_ZIPS,
  NEWPORT_DEC31_DATE,
  newportDec31Day,
  PILOT_VEHICLE,
} from "./fixtures/ocPilot.ts";
import { planNewportDec31 } from "./newport.ts";
import { replayMode, replayNewportDec31 } from "./replay.ts";

describe("Newport Beach Dec 31 plan", () => {
  it("treats Dec 31 as a driving day and returns that laundry on Jan 4", () => {
    expect(isDrivingDay("2026-12-31")).toBe(true);
    expect(isDrivingDay("2026-12-25")).toBe(false);
    expect(isDrivingDay("2027-01-01")).toBe(false);
    expect(returnDate("2026-12-31")).toBe("2027-01-04");
  });

  it("covers the six Newport Coast ZIPs with untimed fixture pickups", () => {
    const day = newportDec31Day();
    expect(day.serviceDate).toBe(NEWPORT_DEC31_DATE);
    expect(day.routeId).toBe(NEWPORT_COAST_ROUTE_ID);
    expect(day.stops).toHaveLength(6);
    expect(day.stops.map((stop) => stop.zip).sort()).toEqual([...NEWPORT_COAST_ZIPS].sort());
    expect(day.stops.every((stop) => stop.kind === "laundry_pickup")).toBe(true);
    expect(day.stops.every((stop) => stop.windowStartMin == null && stop.windowEndMin == null)).toBe(true);
    expect(day.stops.every((stop) => stop.units === 1)).toBe(true);
  });

  it("plans a feasible Dec 31 route that stays inside scheduled hours", () => {
    const result = planNewportDec31();
    expect(result.contract).toBe("routing.v1");
    expect(result.fixture).toBe(true);
    expect(result.persisted).toBe(false);
    expect(result.customer_metrics).toBe("coming_soon");
    expect(result.offers_created).toBe(false);
    expect(result.returnDate).toBe("2027-01-04");
    expect(result.gap).toBeNull();
    expect(result.plan.feasible).toBe(true);
    expect(result.plan.matrixSource).toBe("fallback");
    expect(result.plan.sequence.at(-1)?.kind).toBe("depot_unload");
    expect(result.plan.sequence.filter((stop) => stop.kind !== "depot_unload")).toHaveLength(6);
    expect(result.plan.sequence.every((stop) => stop.etaMin >= PILOT_VEHICLE.shiftStartMin - 1e-6)).toBe(true);
    expect(result.plan.sequence.at(-1)!.etaMin).toBeLessThanOrEqual(PILOT_VEHICLE.shiftEndMin + 1e-6);
    expect(result.plan.peakBags).toBeLessThanOrEqual(PILOT_VEHICLE.bags);
    expect(result.replay.optimized.onTimePct).toBeNull();
    expect(result.replay.optimized.untimedStops).toBe(6);
    expect(result.replay.fixture).toBe(true);
    expect(result.replay.optimized.miles).toBe(27.14);
    expect(result.replay.naive.miles).toBe(32.29);
    expect(result.replay.milesSaved).toBe(5.15);
    expect(result.plan.sequence.filter((stop) => stop.kind !== "depot_unload").map((stop) => stop.id)).toEqual([
      "nb-pu-92663",
      "nb-pu-92660",
      "nb-pu-92662",
      "nb-pu-92661",
      "nb-pu-92625",
      "nb-pu-92657",
    ]);
  });

  it("is deterministic", () => {
    const a = planNewportDec31();
    const b = planNewportDec31();
    expect(a.plan.sequence.map((stop) => stop.id)).toEqual(b.plan.sequence.map((stop) => stop.id));
    expect(a.plan.distanceMeters).toBe(b.plan.distanceMeters);
  });

  it("refuses a closed date and a date that is not the extra pickup day", () => {
    expect(planNewportDec31({ serviceDate: "2027-01-01" }).plan.feasible).toBe(false);
    expect(planNewportDec31({ serviceDate: "2026-12-25" }).plan.feasible).toBe(false);
    expect(planNewportDec31({ serviceDate: "2026-12-30" }).gap).toContain("2026-12-31");
    expect(planNewportDec31({ serviceDate: "2027-01-01" }).gap).toContain("2026-12-31");
  });

  it("replays the Newport fixture without calling it hosted", () => {
    expect(replayMode({ fixture: "newport-dec-31" })).toEqual({ mode: "fixture", fixture: "newport-dec-31" });
    const report = replayNewportDec31();
    expect(report.serviceDate).toBe("2026-12-31");
    expect(report.fixture).toBe(true);
    expect(report.source).toBe("fixture");
  });

  it("keeps supplied hosted windows and does not invent missing ones", () => {
    const day = newportDec31Day();
    const timed = day.stops.map((stop, index) => (
      index === 0 ? { ...stop, windowStartMin: 8 * 60, windowEndMin: 11 * 60 } : stop
    ));
    const result = planNewportDec31({ stops: timed });
    expect(result.fixture).toBe(false);
    expect(result.replay.source).toBe("supplied");
    expect(result.replay.optimized.untimedStops).toBe(5);
    expect(result.customer_metrics).toBe("coming_soon");
  });
});
