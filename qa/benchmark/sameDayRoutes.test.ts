import { describe, expect, it } from "vitest";
import { PLACES, average, days, launchBranches, makeDay, runDay, split } from "./sameDayRoutes.ts";

const served = Object.keys(PLACES).filter((p) => PLACES[p]!.served);

describe("the Same-Day benchmark", () => {
  it("gives the same answer every time", () => {
    const { branches } = launchBranches();
    expect(makeDay(20, served, 3)).toEqual(makeDay(20, served, 3));
    expect(runDay(makeDay(12, served, 3), branches)).toEqual(runDay(makeDay(12, served, 3), branches));
    expect(makeDay(20, served, 3)).not.toEqual(makeDay(20, served, 4));
  });
  it("makes the day it says: every order once, the right share with a store, in real ZIPs", () => {
    const day = makeDay(50, served, 1);
    expect(day.filter((o) => o.chains.length > 0)).toHaveLength(20);
    expect(split(day).flat().map((o) => o.id).sort()).toEqual(day.map((o) => o.id).sort());
    expect(split(day)).toHaveLength(3);
    expect(launchBranches().branches).toHaveLength(35);
  });
  it("adds up: every way does the same stops, and the parts make the whole", () => {
    for (const r of days(12, served, 0.5, 3)) {
      for (const w of [r.apart, r.nearest, r.sorted, r.rapidual]) {
        expect(w.miles).toBeGreaterThanOrEqual(r.laundryMiles * 0.999);
        expect(w.perStoreStop * r.storeStops + r.laundryMiles).toBeCloseTo(w.miles, 6);
        expect(w.co2Kg).toBeCloseTo(w.miles * 0.4, 1);
        expect(w.empty).toBeLessThanOrEqual(w.miles);
      }
      const stops = r.orders + r.storeStops + r.storeOrders;
      for (const w of [r.apart, r.nearest, r.sorted, r.rapidual]) expect(w.stopsPerMile * w.miles).toBeCloseTo(stops, 6);
      expect(r.apart.emptyCut).toBe(0);
    }
  });
  it("drives less than two cars, and less than the nearest branch as it comes", () => {
    const r = average(days(12, served, 0.5, 4));
    expect(r.rapidual.miles).toBeLessThan(r.nearest.miles);
    expect(r.nearest.miles).toBeLessThan(r.apart.miles);
  });
});
