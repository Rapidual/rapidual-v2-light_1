import { afterEach, describe, expect, it, vi } from "vitest";
import { laundryReturnLabel } from "./pushCopy.ts";
import { isServiceWeekday, nextServiceDate, weekendReturnNote } from "./serviceWeek.ts";

describe("the driving week", () => {
  it("is Monday to Friday", () => {
    expect([0, 1, 2, 3, 4, 5, 6].filter(isServiceWeekday)).toEqual([1, 2, 3, 4, 5]);
  });

  it("matches public.next_service_day for a whole week", () => {
    const week = ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10"];
    expect(week.map(nextServiceDate)).toEqual([
      "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-11", "2027-01-11", "2027-01-11",
    ]);
  });

  it("crosses a daylight saving change and a year end", () => {
    expect(nextServiceDate("2027-03-12")).toBe("2027-03-15");
    expect(nextServiceDate("2026-12-31")).toBe("2027-01-01");
    expect(nextServiceDate("not a date")).toBeNull();
  });

  it("explains the wait on Friday only", () => {
    expect(weekendReturnNote("2027-01-08")).toMatch(/Friday pickups come back Monday/);
    expect(weekendReturnNote("2027-01-07")).toBeNull();
  });

  afterEach(() => { vi.useRealTimers(); });

  it("puts the same date in the charge push, by the Pacific day", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-07T18:00:00Z") });
    expect(laundryReturnLabel("2027-01-08T17:00:00Z")).toBe("Mon, Jan 11");
    // 5 PM Thursday in California is already Friday in UTC.
    expect(laundryReturnLabel("2027-01-08T01:00:00Z")).toBe("Fri, Jan 8");
    expect(laundryReturnLabel("")).toBe("");
  });
});
