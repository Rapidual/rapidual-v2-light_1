import { describe, expect, it } from "vitest";
import { storeStatus, timeLabel, type StoreDay } from "./storeHours.ts";

const week: StoreDay[] = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: "10:00:00", closes: "18:30:00" }));
const at = (iso: string, closed: string[] = [], hours = week) => storeStatus(hours, closed, new Date(iso));

describe("whether a store is open", () => {
  it.each([
    ["2027-01-04T10:00:00-08:00", true, "Open until 6:30 PM"],
    ["2027-01-04T18:29:59-08:00", true, "Open until 6:30 PM"],
    ["2027-01-04T18:30:00-08:00", false, "Closed. Opens tomorrow at 10 AM"],
    ["2027-01-04T09:59:00-08:00", false, "Closed. Opens at 10 AM"],
    ["2027-01-08T20:00:00-08:00", false, "Closed. Opens Monday at 10 AM"],
    // 5 PM Sunday in California is already Monday in UTC.
    ["2027-01-04T01:00:00Z", false, "Closed. Opens tomorrow at 10 AM"],
    ["2027-07-05T10:00:00-07:00", true, "Open until 6:30 PM"],
  ])("%s", (iso, open, label) => { expect(at(iso)).toEqual({ open, label }); });

  it("skips a day off", () => {
    expect(at("2027-01-04T12:00:00-08:00", ["2027-01-04", "2027-01-05"]).label).toBe("Closed. Opens Wednesday at 10 AM");
  });
  it("gives a date when it's more than a week away, and none when it never opens", () => {
    const monday = [{ weekday: 1, opens: "09:00:00", closes: "17:00:00" }];
    expect(at("2027-01-04T18:00:00-08:00", [], monday).label).toBe("Closed. Opens Jan 11 at 9 AM");
    expect(at("2027-01-04T12:00:00-08:00", [], []).label).toBe("Closed");
  });
});

it("reads a time the way people say it", () => {
  expect(["00:00:00", "09:05", "12:00", "13:30:00", "24:00:00"].map(timeLabel)).toEqual(["12 AM", "9:05 AM", "12 PM", "1:30 PM", "midnight"]);
});
