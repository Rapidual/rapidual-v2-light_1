import { describe, expect, it } from "vitest";
import { pacificCivil } from "@rapidual/shared";
import { isQuietHours, nextAllowedAt, nextSendWindowStart } from "./quietHours.ts";

/** Instant for a Pacific wall clock, including DST. */
function atPacific(isoLocal: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(isoLocal);
  if (!match) throw new Error(isoLocal);
  const wanted = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6]),
  };
  let utc = Date.UTC(wanted.year, wanted.month - 1, wanted.day, wanted.hour, wanted.minute, wanted.second);
  for (let i = 0; i < 4; i += 1) {
    const seen = pacificCivil(new Date(utc));
    const seenUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second);
    const target = Date.UTC(wanted.year, wanted.month - 1, wanted.day, wanted.hour, wanted.minute, wanted.second);
    utc -= seenUtc - target;
  }
  return new Date(utc);
}

describe("quiet hours in Pacific time", () => {
  it("opens at 8:00 AM PT and closes at 8:00 PM PT", () => {
    expect(pacificCivil(atPacific("2026-12-26T08:00:00")).hour).toBe(8);
    expect(isQuietHours(atPacific("2026-12-26T07:59:59"))).toBe(true);
    expect(isQuietHours(atPacific("2026-12-26T08:00:00"))).toBe(false);
    expect(isQuietHours(atPacific("2026-12-26T19:59:59"))).toBe(false);
    expect(isQuietHours(atPacific("2026-12-26T20:00:00"))).toBe(true);
  });

  it("holds the same window on the spring DST change", () => {
    expect(isQuietHours(atPacific("2026-03-08T07:59:00"))).toBe(true);
    expect(isQuietHours(atPacific("2026-03-08T08:00:00"))).toBe(false);
    expect(isQuietHours(atPacific("2026-03-08T20:00:00"))).toBe(true);
  });

  it("holds the same window on the fall DST change", () => {
    expect(isQuietHours(atPacific("2026-11-01T07:59:00"))).toBe(true);
    expect(isQuietHours(atPacific("2026-11-01T08:00:00"))).toBe(false);
    expect(isQuietHours(atPacific("2026-11-01T19:59:00"))).toBe(false);
    expect(isQuietHours(atPacific("2026-11-01T20:00:00"))).toBe(true);
  });

  it("defers a check-in until 8 AM PT", () => {
    const night = atPacific("2026-12-26T21:15:00");
    const next = nextSendWindowStart(night);
    const civil = pacificCivil(next);
    expect(civil.hour).toBe(8);
    expect(civil.minute).toBe(0);
    expect(civil.day).toBe(27);
  });

  it("lets an opted-in in-flight alert through overnight", () => {
    const night = atPacific("2026-12-26T22:00:00");
    expect(nextAllowedAt(night, true, true).getTime()).toBe(night.getTime());
    expect(nextAllowedAt(night, true, false).getTime()).toBeGreaterThan(night.getTime());
    expect(nextAllowedAt(night, false, true).getTime()).toBeGreaterThan(night.getTime());
  });
});
