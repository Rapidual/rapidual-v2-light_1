import { describe, expect, it } from "vitest";
import { bagQuote, formatUsdFromCents } from "./company";

describe("bag pricing ladder", () => {
  it("matches the published $7 to $5 ladder", () => {
    expect(bagQuote(1)).toEqual({ bags: 1, perBagCents: 700, totalCents: 700 });
    expect(bagQuote(2)).toEqual({ bags: 2, perBagCents: 650, totalCents: 1300 });
    expect(bagQuote(3)).toEqual({ bags: 3, perBagCents: 600, totalCents: 1800 });
    expect(bagQuote(4)).toEqual({ bags: 4, perBagCents: 550, totalCents: 2200 });
    expect(bagQuote(5)).toEqual({ bags: 5, perBagCents: 500, totalCents: 2500 });
    expect(bagQuote(8)).toEqual({ bags: 8, perBagCents: 500, totalCents: 4000 });
  });

  it("formats live totals from cents", () => {
    expect(formatUsdFromCents(700)).toBe("$7.00");
    expect(formatUsdFromCents(650)).toBe("$6.50");
    expect(formatUsdFromCents(2500)).toBe("$25.00");
  });
});
