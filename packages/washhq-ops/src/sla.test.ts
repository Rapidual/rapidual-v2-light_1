import { describe, expect, it } from "vitest";
import {
  dueBackAt,
  dueBackWindowLabel,
  isPlantDay,
  nextPlantDate,
  pacificCivil,
  pacificDate,
  pacificInstant,
  plantMinutesBetween,
  slaBand,
} from "./sla.ts";

describe("turnaround SLA", () => {
  it("returns a Monday pickup on Tuesday by 6 PM Pacific", () => {
    const pickup = pacificInstant("2027-03-08", 10, 0);
    const due = dueBackAt(pickup);
    expect(pacificDate(due)).toBe("2027-03-09");
    expect(pacificCivil(due)).toMatchObject({ hour: 18, minute: 0 });
  });

  it("returns a Friday pickup on Monday, and never on Saturday", () => {
    const pickup = pacificInstant("2027-03-12", 16, 30);
    const due = dueBackAt(pickup);
    expect(pacificDate(due)).toBe("2027-03-15");
    expect(isPlantDay("2027-03-13")).toBe(false);
    expect(nextPlantDate("2027-03-12")).toBe("2027-03-15");
  });

  it("skips a closed plant day the same way it skips a weekend", () => {
    const closed = ["2027-03-12"];
    expect(isPlantDay("2027-03-12", closed)).toBe(false);
    const pickup = pacificInstant("2027-03-11", 14, 0);
    expect(pacificDate(dueBackAt(pickup, closed))).toBe("2027-03-15");
  });

  it("keeps Christmas Day and New Year's Day on the default closed list", async () => {
    const { DEFAULT_CLOSED_DATES } = await import("./sla.ts");
    expect(DEFAULT_CLOSED_DATES).toEqual(["2026-12-25", "2027-01-01"]);
    expect(isPlantDay("2027-03-13")).toBe(false);
  });

  it("counts only plant hours toward the SLA clock", () => {
    const fridayClose = pacificInstant("2027-03-12", 17, 0);
    const mondayOpen = pacificInstant("2027-03-15", 9, 0);
    expect(plantMinutesBetween(fridayClose, mondayOpen)).toBe(60 + 60);
    const overnight = plantMinutesBetween(
      pacificInstant("2027-03-09", 17, 0),
      pacificInstant("2027-03-10", 9, 0),
    );
    expect(overnight).toBe(120);
  });

  it("warns inside two plant hours and marks a missed due time overdue", () => {
    const due = pacificInstant("2027-03-10", 18, 0);
    expect(slaBand(pacificInstant("2027-03-10", 10, 0), due, "washing")).toBe("on_track");
    expect(slaBand(pacificInstant("2027-03-10", 16, 30), due, "folding")).toBe("warning");
    expect(slaBand(pacificInstant("2027-03-10", 18, 1), due, "qc_check")).toBe("overdue");
    expect(slaBand(pacificInstant("2027-03-10", 19, 0), due, "driver_handoff")).toBe("done");
  });

  it("labels the due-back window in plant hours", () => {
    const due = dueBackAt(pacificInstant("2027-03-08", 11, 0));
    expect(dueBackWindowLabel(due)).toContain("8 AM–6 PM");
    expect(dueBackWindowLabel(due)).toContain("due by 6 PM");
  });
});
