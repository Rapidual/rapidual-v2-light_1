import { describe, expect, it } from "vitest";
import { checkServiceHours, isClosedDate, returnDateForPickup } from "./hours.ts";

/** Wednesday Dec 23, 2026, 10:00 AM Pacific (PST, UTC-8). */
const wedMorning = new Date("2026-12-23T18:00:00.000Z");
/** Wednesday Dec 23, 2026, 8:30 PM Pacific. */
const wedEvening = new Date("2026-12-24T04:30:00.000Z");
/** Saturday Dec 26, 2026, 10:00 AM Pacific. */
const satMorning = new Date("2026-12-26T18:00:00.000Z");
/** Friday Dec 25, 2026, 10:00 AM Pacific — Christmas Day. */
const christmas = new Date("2026-12-25T18:00:00.000Z");
/** Friday Jan 1, 2027, 10:00 AM Pacific — New Year's Day. */
const newYear = new Date("2027-01-01T18:00:00.000Z");
/** Friday Dec 18, 2026, 10:00 AM Pacific. */
const fridayMorning = new Date("2026-12-18T18:00:00.000Z");

describe("closed dates", () => {
  it("closes Christmas Day and New Year's Day every year", () => {
    expect(isClosedDate("2026-12-25")).toBe(true);
    expect(isClosedDate("2027-01-01")).toBe(true);
    expect(isClosedDate("2028-12-25")).toBe(true);
    expect(isClosedDate("2026-12-24")).toBe(false);
  });
});

describe("on-demand hours", () => {
  it("is open all hours in a pilot ZIP", () => {
    const hours = checkServiceHours({ now: wedMorning, zip: "92660", mode: "on_demand" });
    expect(hours.open).toBe(true);
    expect(hours.reason).toBeNull();
  });

  it("stays open Saturday during on-demand hours", () => {
    expect(checkServiceHours({ now: satMorning, zip: "92618", mode: "on_demand" }).open).toBe(true);
  });

  it("stays open after 8 PM", () => {
    const hours = checkServiceHours({ now: wedEvening, zip: "92660", mode: "on_demand" });
    expect(hours.open).toBe(true);
    expect(hours.reason).toBeNull();
  });

  it("closes Christmas Day and New Year's Day", () => {
    expect(checkServiceHours({ now: christmas, zip: "92660", mode: "on_demand" }).open).toBe(false);
    expect(checkServiceHours({ now: newYear, zip: "92660", mode: "on_demand" }).reason).toBe("We're closed today.");
  });

  it("refuses a ZIP outside the 21", () => {
    const hours = checkServiceHours({ now: wedMorning, zip: "92701", mode: "on_demand" });
    expect(hours.open).toBe(false);
    expect(hours.nextPickupDate).toBeNull();
  });
});

describe("scheduled hours", () => {
  it("is open every day, all hours", () => {
    expect(checkServiceHours({ now: wedMorning, zip: "92660", mode: "scheduled" }).open).toBe(true);
  });

  it("is open Saturday", () => {
    const hours = checkServiceHours({ now: satMorning, zip: "92660", mode: "scheduled" });
    expect(hours.open).toBe(true);
    expect(hours.nextPickupDate).toBe("2026-12-26");
  });

  it("stays open after 6 PM", () => {
    const hours = checkServiceHours({ now: new Date("2026-12-24T03:30:00.000Z"), zip: "92660", mode: "scheduled" });
    expect(hours.open).toBe(true);
  });

  it("returns Friday pickups on Saturday", () => {
    expect(returnDateForPickup("2026-12-18")).toBe("2026-12-19");
    const hours = checkServiceHours({ now: fridayMorning, zip: "92660", mode: "scheduled" });
    expect(hours.open).toBe(true);
    expect(hours.returnDate).toBe("2026-12-19");
    expect(hours.returnNote).toBeNull();
  });

  it("skips Christmas when looking for the next scheduled day", () => {
    const hours = checkServiceHours({ now: christmas, zip: "92660", mode: "scheduled" });
    expect(hours.open).toBe(false);
    expect(hours.nextPickupDate).toBe("2026-12-26");
  });
});
