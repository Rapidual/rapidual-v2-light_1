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

  it("returns a Friday pickup on Saturday", () => {
    const pickup = pacificInstant("2027-03-12", 16, 30);
    const due = dueBackAt(pickup);
    expect(pacificDate(due)).toBe("2027-03-13");
    expect(isPlantDay("2027-03-13")).toBe(true);
    expect(nextPlantDate("2027-03-12")).toBe("2027-03-13");
  });

  it("skips a closed plant day", () => {
    const closed = ["2027-03-12"];
    expect(isPlantDay("2027-03-12", closed)).toBe(false);
    const pickup = pacificInstant("2027-03-11", 14, 0);
    expect(pacificDate(dueBackAt(pickup, closed))).toBe("2027-03-13");
  });

  it("keeps Christmas Day and New Year's Day on the default closed list", async () => {
    const { DEFAULT_CLOSED_DATES } = await import("./sla.ts");
    expect(DEFAULT_CLOSED_DATES).toEqual(["2026-12-25", "2027-01-01"]);
    expect(isPlantDay("2027-03-13")).toBe(true);
    expect(isPlantDay("2026-12-25")).toBe(false);
  });

  it("counts every hour except a closed day", () => {
    const fridayEvening = pacificInstant("2027-03-12", 17, 0);
    const saturdayMorning = pacificInstant("2027-03-13", 9, 0);
    expect(plantMinutesBetween(fridayEvening, saturdayMorning)).toBe(16 * 60);
    const overnight = plantMinutesBetween(
      pacificInstant("2027-03-09", 17, 0),
      pacificInstant("2027-03-10", 9, 0),
    );
    expect(overnight).toBe(16 * 60);
    expect(plantMinutesBetween(pacificInstant("2026-12-25", 10, 0), pacificInstant("2026-12-25", 12, 0))).toBe(0);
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
    expect(dueBackWindowLabel(due)).toContain("due by 6 PM");
    expect(dueBackWindowLabel(due)).not.toContain("8 AM–6 PM");
  });
});
