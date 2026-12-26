import { describe, expect, it } from "vitest";
import {
  canSkipPickup,
  isPickupDay,
  nextWeekdayOnOrAfter,
  pacificInstant,
  pickupDayOnOrAfter,
  returnDateForPickup,
  skipCutoffAt,
} from "./calendar.ts";

describe("Mon–Fri service week and closed dates", () => {
  it("refuses Saturday and Sunday scheduled pickups", () => {
    expect(isPickupDay("2027-01-09")).toBe(false);
    expect(isPickupDay("2027-01-10")).toBe(false);
    expect(isPickupDay("2027-01-08")).toBe(true);
  });

  it("closes December 25 and January 1", () => {
    expect(isPickupDay("2026-12-25")).toBe(false);
    expect(isPickupDay("2027-01-01")).toBe(false);
  });

  it("rolls a holiday pickup onto the next driving day", () => {
    // 2026-12-25 is a Friday.
    expect(pickupDayOnOrAfter("2026-12-25")).toBe("2026-12-28");
    // 2027-01-01 is a Friday.
    expect(pickupDayOnOrAfter("2027-01-01")).toBe("2027-01-04");
  });

  it("returns Friday bags on Monday, and Monday when Friday was closed", () => {
    expect(returnDateForPickup("2027-01-08")).toBe("2027-01-11");
    expect(returnDateForPickup("2026-12-24")).toBe("2026-12-28");
    expect(returnDateForPickup("2026-12-28")).toBe("2026-12-29");
  });

  it("rolls a preferred Friday that lands on New Year's Day", () => {
    expect(nextWeekdayOnOrAfter("2026-12-28", 5)).toBe("2027-01-04");
  });
});

describe("skip cutoff", () => {
  it("closes skips at 6 PM Pacific the day before pickup", () => {
    const cutoff = skipCutoffAt("2027-01-08");
    expect(cutoff).not.toBeNull();
    const before = pacificInstant("2027-01-07", 17, 59);
    const after = pacificInstant("2027-01-07", 18, 0);
    expect(before && canSkipPickup("2027-01-08", before)).toBe(true);
    expect(after && canSkipPickup("2027-01-08", after)).toBe(false);
  });
});
