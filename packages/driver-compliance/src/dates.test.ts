import { describe, expect, it } from "vitest";
import { calendarQuarter, periodEnd } from "./dates.ts";
import { ratesForDay, SEEDED_RATE_SCHEDULES } from "./rates.ts";

describe("period and rate dates", () => {
  it("closes a 14-day period on the thirteenth day after the start", () => {
    expect(periodEnd("2026-12-28")).toBe("2027-01-10");
  });

  it("looks up the rate in force on a given day", () => {
    expect(ratesForDay(SEEDED_RATE_SCHEDULES, "2026-12-28").minWageCents).toBe(1690);
    expect(ratesForDay(SEEDED_RATE_SCHEDULES, "2027-01-04").mileCents).toBe(38);
  });

  it("counts the days in a leap-year first quarter", () => {
    expect(calendarQuarter("2028-02-10").days).toBe(91);
  });

  it("closes the fourth quarter on December 31", () => {
    expect(calendarQuarter("2026-12-28")).toMatchObject({ quarter: 4, start: "2026-10-01", end: "2026-12-31", days: 92 });
  });
});
