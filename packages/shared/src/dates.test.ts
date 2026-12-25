import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addDays, clockLabel, dayAndWindow, dayLabel, daySpanLabel, longDayLabel, momentLabel, pacificDate, relativeDayLabel, shortDayLabel, weekdayLabel, whenLabel, yearDayLabel,
} from "./dates.ts";
import { pickupWindowAt } from "./serviceWeek.ts";

const NOW = new Date("2026-12-08T20:00:00Z"); // Tue, Dec 8, noon in Orange County.

describe("dates people read", () => {
  it("writes a stop as a day and a window", () => {
    expect(dayAndWindow("2026-12-08", "2–6 PM", NOW)).toBe("Tue, Dec 8 · 2–6 PM");
    expect(dayAndWindow("2026-12-08", null, NOW)).toBe("Tue, Dec 8");
    expect(dayAndWindow("2026-12-08", undefined, NOW)).toBe("Tue, Dec 8");
  });

  it("writes days", () => {
    expect(dayLabel("2026-12-08", NOW)).toBe("Tue, Dec 8");
    expect(longDayLabel("2026-12-08")).toBe("Tuesday, December 8");
    expect(weekdayLabel("2026-12-08")).toBe("Tuesday");
    expect(shortDayLabel("2026-12-08")).toBe("Dec 8");
    expect(daySpanLabel("2026-12-07", "2026-12-13")).toBe("Dec 7 – Dec 13");
    expect(["2026-12-08", "2026-12-09", "2026-12-10"].map((d) => relativeDayLabel(d, NOW))).toEqual(["Today", "Tomorrow", "Thu, Dec 10"]);
  });

  it("always gives the year when it matters", () => {
    expect(yearDayLabel("2099-01-31")).toBe("Jan 31, 2099");
    expect(yearDayLabel("soon")).toBe("");
  });

  it("adds the year only to a day in an earlier year", () => {
    expect(dayLabel("2025-12-08", NOW)).toBe("Mon, Dec 8, 2025");
    expect(dayLabel("2027-01-04", NOW)).toBe("Mon, Jan 4");
  });

  it("writes times in Orange County, with a plain space, in winter and summer", () => {
    expect(clockLabel("2026-12-08T22:15:00Z")).toBe("2:15 PM");
    expect(clockLabel("2026-07-08T22:15:00Z")).toBe("3:15 PM");
    expect(momentLabel("2026-12-08T22:15:00Z", NOW)).toBe("Tue, Dec 8 · 2:15 PM");
    expect(whenLabel("2026-12-08T22:15:00Z", NOW)).toBe("2:15 PM");
    expect(whenLabel("2026-12-07T22:15:00Z", NOW)).toBe("Mon, Dec 7 · 2:15 PM");
  });

  it("puts a late evening on the right day", () => {
    // 11 PM on Tuesday in Orange County is already Wednesday in UTC.
    expect(dayLabel("2026-12-09T07:00:00Z", NOW)).toBe("Tue, Dec 8");
    expect(pacificDate("2026-12-09T07:00:00Z")).toBe("2026-12-08");
  });

  it("counts days across months, years, and the clock change", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("shows nothing for a value it can't read, never Invalid Date", () => {
    for (const bad of ["", "soon", "2026-13-99x"]) {
      expect([dayLabel(bad), clockLabel(bad), momentLabel(bad), longDayLabel(bad), dayAndWindow(bad), addDays(bad, 1)].join("")).toBe("");
    }
  });

  it("finds the window an order was booked for", () => {
    expect(pickupWindowAt("2026-12-08T22:00:00Z")?.label).toBe("2–6 PM");
    expect(pickupWindowAt("2026-07-08T15:00:00Z")?.label).toBe("8–11 AM");
    expect(pickupWindowAt("2026-12-08T23:00:00Z")).toBeNull();
    expect(pickupWindowAt("")).toBeNull();
  });
});

describe("one place formats dates", () => {
  const root = join(__dirname, "../../..");
  const files = (dir: string): string[] =>
    readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? (e.name === "node_modules" ? [] : files(join(dir, e.name))) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(root, dir, e.name)] : []);

  it("every screen uses these labels, so a raw or local date can't slip in", () => {
    const own = /toLocale(Date|Time)String|DateTimeFormat|toLocaleString\([^)]*(timeZone|month|weekday|hour)/;
    // A database date put straight on screen: {x.serviceDate} or `${x.serviceDate} ·`.
    const raw = />\{[\w.?]*(serviceDate|service_date|returnDate)\}|\$\{[\w.?]*(serviceDate|service_date|returnDate)\} [·,]/;
    const found = ["apps/consumer/app", "apps/consumer/src", "packages/shared/src", "packages/utils/src", "packages/ui/src"]
      .flatMap(files)
      .filter((f) => !f.endsWith("shared/src/dates.ts"))
      .flatMap((f) => readFileSync(f, "utf8").split("\n").flatMap((line, i) => (own.test(line) || raw.test(line) ? [`${relative(root, f)}:${i + 1}`] : [])));
    expect(found).toEqual([]);
  });
});
