import { describe, expect, it } from "vitest";
import { ZIP_POINTS } from "./fixtures/ocPilot.ts";
import { dailyReplayReport, replayDay, replayMode, replayOcPilot } from "./replay.ts";
import type { HostedReplayStop } from "./replay.ts";

function hosted(partial: Partial<HostedReplayStop> & Pick<HostedReplayStop, "id" | "kind" | "lat" | "lng">): HostedReplayStop {
  return { units: 1, ...partial };
}

describe("replay mode", () => {
  it("loads the service date when stops are omitted", () => {
    expect(replayMode({ service_date: "2026-12-29" })).toEqual({ mode: "hosted", serviceDate: "2026-12-29" });
    expect(replayMode({ service_date: "2026-12-29", stops: [] })).toEqual({ mode: "hosted", serviceDate: "2026-12-29" });
  });

  it("replays stops the admin sends", () => {
    expect(replayMode({
      service_date: "2026-12-29",
      stops: [{ id: "a" }],
    })).toEqual({ mode: "supplied", serviceDate: "2026-12-29" });
  });

  it("keeps the OC fixture when no service date is sent", () => {
    expect(replayMode({})).toEqual({ mode: "fixture", fixture: "oc-pilot-day" });
    expect(replayMode({ fixture: "oc-pilot-day" })).toEqual({ mode: "fixture", fixture: "oc-pilot-day" });
    expect(replayMode({ fixture: "newport-dec-31" })).toEqual({ mode: "fixture", fixture: "newport-dec-31" });
  });
});

describe("daily replay report", () => {
  it("labels every OC fixture number as fixture", () => {
    const report = replayOcPilot();
    expect(report.fixture).toBe(true);
    expect(report.source).toBe("fixture");
    expect(report.optimized.miles).toBe(124.86);
    expect(report.naive.miles).toBe(211.12);
    expect(report.milesSaved).toBe(86.26);
    expect(report.optimized.stopsPerHour).toBe(3.15);
    expect(report.optimized.onTimePct).toBe(100);
    expect(report.optimized.untimedStops).toBe(0);
    expect(report.naive.untimedStops).toBe(0);
  });

  it("keeps the fixture beside a service date with no hosted stops", () => {
    const daily = dailyReplayReport({ serviceDate: "2026-12-29", hostedStops: [] });
    expect(daily.persisted).toBe(false);
    expect(daily.hosted).toBeNull();
    expect(daily.hostedStops).toBe(0);
    expect(daily.gap).toBe("No hosted stops for this service date.");
    expect(daily.fixtureReport.fixture).toBe(true);
    expect(daily.fixtureReport.milesSaved).toBe(86.26);
  });

  it("replays hosted stops by driver and reports miles saved against naive seq", () => {
    const irvine = ZIP_POINTS["92612"]!;
    const beach = ZIP_POINTS["92649"]!;
    const stops: HostedReplayStop[] = [
      hosted({ id: "a-ret", kind: "laundry_return", lat: irvine.lat, lng: irvine.lng, units: 2, orderId: "a", seq: 2, driverId: "drv-a", windowEndMin: 12 * 60 }),
      hosted({ id: "a-pu", kind: "laundry_pickup", lat: irvine.lat + 0.01, lng: irvine.lng, units: 2, orderId: "b", seq: 1, driverId: "drv-a", windowStartMin: 11 * 60, windowEndMin: 14 * 60 }),
      hosted({ id: "b-pu", kind: "laundry_pickup", lat: beach.lat, lng: beach.lng, units: 1, orderId: "c", seq: 1, driverId: "drv-b" }),
    ];
    const daily = dailyReplayReport({ serviceDate: "2026-12-29", hostedStops: stops });
    expect(daily.hosted?.source).toBe("hosted");
    expect(daily.hosted?.fixture).toBe(false);
    expect(daily.hostedStops).toBe(3);
    expect(daily.drivers.map((row) => row.driverId).sort()).toEqual(["drv-a", "drv-b"]);
    expect(daily.hosted?.optimized.stops).toBe(3);
    expect(daily.hosted?.milesSaved).toBeGreaterThanOrEqual(0);
    expect(daily.hosted?.optimized.untimedStops).toBe(1);
    expect(daily.hosted?.optimized.onTimePct).not.toBeNull();
    expect(daily.fixtureReport.fixture).toBe(true);
    expect(daily.gap).toBeNull();
  });

  it("leaves stops with no window out of on-time percent", () => {
    const here = ZIP_POINTS["92614"]!;
    const report = replayDay({
      serviceDate: "2026-12-29",
      stops: [
        hosted({ id: "timed", kind: "laundry_pickup", lat: here.lat, lng: here.lng, seq: 1, windowEndMin: 1 }),
        hosted({ id: "untimed", kind: "laundry_return", lat: here.lat + 0.01, lng: here.lng, seq: 2 }),
      ],
      source: "hosted",
    });
    expect(report.optimized.untimedStops).toBe(1);
    expect(report.optimized.lateStops).toBe(1);
    expect(report.optimized.onTimeStops).toBe(0);
    expect(report.optimized.onTimePct).toBe(0);
  });

  it("does not report 100% on time when every stop is untimed", () => {
    const here = ZIP_POINTS["92614"]!;
    const report = replayDay({
      serviceDate: "2026-12-29",
      stops: [hosted({ id: "only", kind: "laundry_return", lat: here.lat, lng: here.lng, seq: 1 })],
      source: "hosted",
    });
    expect(report.optimized.untimedStops).toBe(1);
    expect(report.optimized.onTimePct).toBeNull();
    expect(report.naive.onTimePct).toBeNull();
  });

  it("replays admin-supplied stops without calling them hosted", () => {
    const here = ZIP_POINTS["92614"]!;
    const report = replayDay({
      serviceDate: "2026-12-29",
      stops: [hosted({ id: "only", kind: "laundry_pickup", lat: here.lat, lng: here.lng, seq: 1 })],
      source: "supplied",
    });
    expect(report.source).toBe("supplied");
    expect(report.fixture).toBe(false);
    expect(report.optimized.stops).toBe(1);
    expect(report.optimized.untimedStops).toBe(1);
    expect(report.optimized.onTimePct).toBeNull();
    expect(report.milesSaved).toBe(0);
  });
});
