import { describe, expect, it } from "vitest";
import { returnDate } from "./calendar.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { attachPickupDates, scheduleWashhqIntake, withDueBack } from "./intake.ts";
import { optimizeRoute } from "./optimize.ts";
import { replayOcPilot } from "./replay.ts";
import type { RoutingStop } from "./types.ts";

describe("scheduleWashhqIntake", () => {
  it("defaults to 80 bags and returns a Friday intake on Saturday", () => {
    expect(returnDate("2026-12-18")).toBe("2026-12-19");
    const schedule = scheduleWashhqIntake({
      pickups: [{ id: "fri", pickupDate: "2026-12-18", bags: 80, orderId: "ord-fri" }],
    });
    expect(schedule.intakeBags).toBe(80);
    expect(schedule.admissions).toEqual([expect.objectContaining({
      id: "fri",
      intakeDate: "2026-12-18",
      dueBackDate: "2026-12-19",
      bags: 80,
      overflowDays: 0,
    })]);
    expect(schedule.days[0]?.usedBags).toBe(80);
    expect(schedule.waiting).toEqual([]);
  });

  it("rolls overflow to the next driving day and moves that due-back date", () => {
    const schedule = scheduleWashhqIntake({
      pickups: [
        { id: "a", pickupDate: "2026-12-18", bags: 50, orderId: "oa" },
        { id: "b", pickupDate: "2026-12-18", bags: 40, orderId: "ob" },
      ],
    });
    expect(schedule.admissions.find((row) => row.id === "a")).toMatchObject({
      intakeDate: "2026-12-18",
      dueBackDate: "2026-12-19",
      overflowDays: 0,
    });
    expect(schedule.admissions.find((row) => row.id === "b")).toMatchObject({
      intakeDate: "2026-12-19",
      dueBackDate: "2026-12-20",
      overflowDays: 1,
    });
    expect(schedule.days.map((day) => [day.intakeDate, day.usedBags])).toEqual([
      ["2026-12-18", 50],
      ["2026-12-19", 40],
    ]);
  });

  it("skips Christmas and keeps whole orders together", () => {
    const schedule = scheduleWashhqIntake({
      pickups: [
        { id: "eve", pickupDate: "2026-12-24", bags: 40, orderId: "eve" },
        { id: "late", pickupDate: "2026-12-24", bags: 50, orderId: "late" },
      ],
    });
    expect(schedule.admissions.find((row) => row.id === "eve")?.dueBackDate).toBe("2026-12-26");
    expect(schedule.admissions.find((row) => row.id === "late")).toMatchObject({
      intakeDate: "2026-12-26",
      dueBackDate: "2026-12-27",
    });
    expect(schedule.days.some((day) => day.intakeDate === "2026-12-25")).toBe(false);
  });

  it("holds an order that is larger than the daily intake", () => {
    const schedule = scheduleWashhqIntake({
      pickups: [{ id: "huge", pickupDate: "2026-12-28", bags: 81, orderId: "huge" }],
    });
    expect(schedule.admissions).toEqual([]);
    expect(schedule.held).toEqual([expect.objectContaining({ id: "huge", reason: "order exceeds WashHQ intake" })]);
  });
});

describe("due-back order on the driver plan", () => {
  it("surfaces earlier due-back dates first without changing OC fixture miles", () => {
    const report = replayOcPilot();
    expect(report.optimized.miles).toBe(124.86);

    const returns: RoutingStop[] = [
      { id: "ret-late", kind: "laundry_return", lat: 33.70, lng: -117.82, units: 2, orderId: "late", pickupDate: "2026-12-24", windowEndMin: 18 * 60 },
      { id: "ret-early", kind: "laundry_return", lat: 33.68, lng: -117.83, units: 2, orderId: "early", pickupDate: "2026-12-22", windowEndMin: 18 * 60 },
    ];
    const plan = optimizeRoute({
      depot: PILOT_DEPOT,
      stops: returns,
      vehicle: PILOT_VEHICLE,
      serviceDate: "2026-12-28",
    });
    expect(plan.dueBackOrder.map((row) => row.id)).toEqual(["ret-early", "ret-late"]);
    expect(plan.dueBackOrder[0]).toMatchObject({ dueBackDate: "2026-12-23", rank: 1, overdue: true });
    expect(plan.dueBackOrder[1]).toMatchObject({ dueBackDate: "2026-12-26", rank: 2, overdue: true });
    expect(plan.sequence.find((stop) => stop.id === "ret-early")?.dueBackRank).toBe(1);
    expect(plan.sequence.find((stop) => stop.id === "ret-late")?.dueBackDate).toBe("2026-12-26");
  });

  it("uses intake overflow dates when admissions are supplied", () => {
    const schedule = scheduleWashhqIntake({
      pickups: [
        { id: "a", pickupDate: "2026-12-18", bags: 50, orderId: "oa" },
        { id: "b", pickupDate: "2026-12-18", bags: 40, orderId: "ob" },
      ],
    });
    const stops: RoutingStop[] = [
      { id: "ret-a", kind: "laundry_return", lat: 33.68, lng: -117.83, units: 50, orderId: "oa", pickupDate: "2026-12-18" },
      { id: "ret-b", kind: "laundry_return", lat: 33.70, lng: -117.82, units: 40, orderId: "ob", pickupDate: "2026-12-18" },
    ];
    const base = optimizeRoute({
      depot: PILOT_DEPOT,
      stops,
      vehicle: { ...PILOT_VEHICLE, bags: 90 },
      serviceDate: "2026-12-21",
    });
    const plan = withDueBack(base, stops, schedule.admissions);
    expect(plan.dueBackOrder.find((row) => row.id === "ret-a")?.dueBackDate).toBe("2026-12-19");
    expect(plan.dueBackOrder.find((row) => row.id === "ret-b")?.dueBackDate).toBe("2026-12-20");
    expect(plan.dueBackOrder.map((row) => row.id)).toEqual(["ret-a", "ret-b"]);
  });

  it("fills a missing return pickup date from the pickup stop", () => {
    const stops: RoutingStop[] = attachPickupDates(
      [{ id: "ret", kind: "laundry_return", lat: 33.68, lng: -117.83, units: 2, orderId: "o1" }],
      new Map([["o1", "2026-12-18"]]),
    );
    expect(stops[0]?.pickupDate).toBe("2026-12-18");
  });

  it("leaves the OC fixture day feasible and on time", () => {
    const day = ocPilotDay();
    const plan = optimizeRoute({
      depot: PILOT_DEPOT,
      stops: day.stops,
      vehicle: PILOT_VEHICLE,
      serviceDate: day.serviceDate,
    });
    expect(plan.feasible).toBe(true);
    expect(plan.lateStops).toBe(0);
    expect(plan.dueBackOrder.length).toBe(day.stops.filter((stop) => stop.kind === "laundry_return").length);
  });
});
