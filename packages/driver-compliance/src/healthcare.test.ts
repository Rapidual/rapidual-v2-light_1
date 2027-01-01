import { describe, expect, it } from "vitest";
import { calendarQuarter } from "./dates.ts";
import { healthcareEligibility, healthcareFromWeeks, stipendTier } from "./healthcare.ts";

describe("quarterly healthcare stipend", () => {
  it("uses calendar quarter bounds", () => {
    expect(calendarQuarter("2027-02-10")).toMatchObject({ year: 2027, quarter: 1, start: "2027-01-01", end: "2027-03-31" });
  });

  it("places a driver under 15 hours a week in the none tier", () => {
    const quarter = calendarQuarter("2027-02-10");
    const minutes = Math.floor(14.9 * (quarter.days / 7) * 60);
    const result = healthcareEligibility({ driverId: "d1", asOf: "2027-02-10", engagedMinutes: minutes });
    expect(result.tier).toBe("none");
    expect(result.stipendPercent).toBe(0);
    expect(result.hoursToHalf).toBeGreaterThan(0);
    expect(result.summary).toContain("50% stipend tier");
  });

  it("awards the 50% tier at 15 average weekly engaged hours", () => {
    const quarter = calendarQuarter("2027-02-10");
    const minutes = Math.ceil(15 * (quarter.days / 7) * 60);
    const result = healthcareEligibility({ driverId: "d1", asOf: "2027-02-10", engagedMinutes: minutes });
    expect(result.averageWeeklyHours).toBeGreaterThanOrEqual(15);
    expect(result.tier).toBe("half");
    expect(result.stipendPercent).toBe(50);
  });

  it("awards the 100% tier at 25 average weekly engaged hours", () => {
    const quarter = calendarQuarter("2027-02-10");
    const minutes = Math.ceil(25 * (quarter.days / 7) * 60);
    const result = healthcareEligibility({ driverId: "d1", asOf: "2027-02-10", engagedMinutes: minutes });
    expect(result.averageWeeklyHours).toBeGreaterThanOrEqual(25);
    expect(result.tier).toBe("full");
    expect(result.stipendPercent).toBe(100);
    expect(result.hoursToFull).toBe(0);
  });

  it("sums weekly engaged minutes inside the quarter", () => {
    const result = healthcareFromWeeks({
      driverId: "d1",
      asOf: "2027-02-10",
      weeks: [
        { weekStart: "2027-01-04", engagedMinutes: 20 * 60 },
        { weekStart: "2027-01-11", engagedMinutes: 20 * 60 },
      ],
    });
    expect(result.engagedMinutes).toBe(40 * 60);
    expect(stipendTier(result.averageWeeklyHours)).toBe(result.tier);
  });
});
