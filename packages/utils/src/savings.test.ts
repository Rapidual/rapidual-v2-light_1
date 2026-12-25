import { describe, it, expect } from "vitest";
import {
  savingsFor, orderValue, SAVINGS_PER_BAG, SAVINGS_BASE, VALUE_RATES,
  REAL_PRICE_FLOOR, CAP_REAL_PRICE, SUSTAINABILITY_INPUTS, HOME_LOADS_PER_BAG,
} from "./index.ts";

const r2 = (n: number) => Math.round(n * 100) / 100;

describe("savingsFor (derived from cited constants)", () => {
  it("scales linearly with bags", () => {
    const s = savingsFor(3);
    expect(s.gallons).toBe(SAVINGS_BASE.gallons + SAVINGS_PER_BAG.gallons * 3);
    expect(s.kwh).toBe(r2(SAVINGS_BASE.kwh + SAVINGS_PER_BAG.kwh * 3));
    expect(s.minutes).toBe(SAVINGS_BASE.minutes + SAVINGS_PER_BAG.minutes * 3);
  });
  it("has no CO₂. That comes only from measured routes", () => {
    expect(JSON.stringify([savingsFor(3), Object.keys(SUSTAINABILITY_INPUTS)])).not.toMatch(/co2/i);
  });
  it("prices each unit with the value rates", () => {
    const s = savingsFor(2);
    expect(s.value.water).toBe(r2(s.gallons * VALUE_RATES.water));
    expect(s.value.energy).toBe(r2(s.kwh * VALUE_RATES.energy));
    expect(s.value.total).toBe(r2(s.value.water + s.value.energy + s.value.time));
  });
  it("is zero for zero bags", () => {
    expect(savingsFor(0).value.total).toBe(0);
  });
});

describe("orderValue", () => {
  it("floors the real price when savings exceed the order (cap on)", () => {
    if (!CAP_REAL_PRICE) return;
    const total = 19.5;
    const { savings, realPrice } = orderValue(total, 3);
    expect(realPrice).toBe(REAL_PRICE_FLOOR);
    expect(r2(savings + realPrice)).toBe(total);
  });
  it("never returns a negative real price (cap on)", () => {
    if (!CAP_REAL_PRICE) return;
    const { realPrice } = orderValue(5, 10);
    expect(realPrice).toBeGreaterThanOrEqual(0);
  });
});

describe("per-bag figures (15-lb bag vs home laundry)", () => {
  const I = SUSTAINABILITY_INPUTS;
  it("treats a capped bag as bag lb / DOE test load lb home loads", () => {
    expect(HOME_LOADS_PER_BAG).toBeCloseTo(I.bagLb.value / I.homeLoadLb.value, 6);
  });
  it("nets home water against tunnel-washer water", () => {
    const expected = HOME_LOADS_PER_BAG * I.homeWaterGalPerLoad.value - I.bagLb.value * I.facilityWaterGalPerLb.value;
    expect(SAVINGS_PER_BAG.gallons).toBe(Math.round(expected));
  });
  it("lands on the documented per-bag numbers", () => {
    expect(SAVINGS_PER_BAG).toEqual({ gallons: 13, kwh: 4.93, minutes: 54 });
  });
  it("labels every input as cited or assumption with a source", () => {
    for (const input of Object.values(I)) {
      expect(["cited", "assumption"]).toContain(input.kind);
      expect(input.source.length).toBeGreaterThan(10);
    }
  });
});

describe("orderValue with the cap off", () => {
  it("shows the full value and lets the real price go negative", () => {
    if (CAP_REAL_PRICE) return;
    const { savings, realPrice } = orderValue(7, 1);
    expect(savings).toBe(savingsFor(1).value.total);
    expect(realPrice).toBeLessThan(0);
    expect(r2(savings + realPrice)).toBe(7);
    expect(realPrice).toBe(-3.55);
  });
});
