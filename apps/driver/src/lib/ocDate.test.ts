import { describe, expect, it } from "vitest";
import { ocClockMinutes } from "./ocDate";

describe("ocClockMinutes", () => {
  it("uses America/Los_Angeles, not the phone timezone", () => {
    // 2026-12-11 01:00 UTC is 17:00 the previous evening in Pacific Standard Time.
    expect(ocClockMinutes(new Date("2026-12-11T01:00:00Z"))).toBe(17 * 60);
    // 2026-07-11 19:00 UTC is 12:00 noon in Pacific Daylight Time.
    expect(ocClockMinutes(new Date("2026-07-11T19:00:00Z"))).toBe(12 * 60);
  });
});
