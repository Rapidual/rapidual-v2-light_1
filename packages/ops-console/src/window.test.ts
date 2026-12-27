import { describe, expect, it } from "vitest";
import { evaluateOnDemandWindow } from "./window.ts";
import type { RawAppSetting } from "./types.ts";

const on: RawAppSetting[] = [{ key: "on_demand", value: { enabled: true } }];
const off: RawAppSetting[] = [{ key: "on_demand", value: { enabled: false } }];

describe("on-demand window", () => {
  it("is open at 10 AM Pacific on a normal weekday when enabled", () => {
    // 18:00 UTC is 10:00 AM PST on Dec 28, 2026.
    const status = evaluateOnDemandWindow(new Date("2026-12-28T18:00:00.000Z"), on);
    expect(status.open).toBe(true);
    expect(status.reason).toBe("open");
    expect(status.pilotZipCount).toBe(21);
    expect(status.opens).toBe("8 AM");
    expect(status.closes).toBe("8 PM");
  });

  it("is closed before 8 AM Pacific", () => {
    const status = evaluateOnDemandWindow(new Date("2026-12-28T15:30:00.000Z"), on);
    expect(status.open).toBe(false);
    expect(status.reason).toBe("hours");
  });

  it("is closed at 8 PM Pacific", () => {
    const status = evaluateOnDemandWindow(new Date("2026-12-29T04:00:00.000Z"), on);
    expect(status.open).toBe(false);
    expect(status.reason).toBe("hours");
  });

  it("is closed on Christmas Day even during hours", () => {
    const status = evaluateOnDemandWindow(new Date("2026-12-25T20:00:00.000Z"), on);
    expect(status.open).toBe(false);
    expect(status.reason).toBe("closed_date");
    expect(status.closedFor).toBe("Christmas Day");
  });

  it("is closed on New Year's Day", () => {
    const status = evaluateOnDemandWindow(new Date("2027-01-01T20:00:00.000Z"), on);
    expect(status.reason).toBe("closed_date");
    expect(status.closedFor).toBe("New Year's Day");
  });

  it("reports disabled when the switch is off", () => {
    const status = evaluateOnDemandWindow(new Date("2026-12-28T18:00:00.000Z"), off);
    expect(status.open).toBe(false);
    expect(status.reason).toBe("disabled");
  });
});
