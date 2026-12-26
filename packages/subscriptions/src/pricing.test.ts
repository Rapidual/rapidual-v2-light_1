import { describe, expect, it } from "vitest";
import { bagTierCents, bundlePriceCents, quoteSubscriptionPickup } from "./pricing.ts";

describe("the official bag pricing ladder", () => {
  it("prices 1 / 2 / 3 / 4 / 5+ bags at $7 / $6.50 / $6 / $5.50 / $5", () => {
    expect([1, 2, 3, 4, 5, 8].map(bagTierCents)).toEqual([700, 650, 600, 550, 500, 500]);
  });

  it("quotes the ladder subtotal before a plan discount", () => {
    expect(quoteSubscriptionPickup(1).amountCents).toBe(700);
    expect(quoteSubscriptionPickup(2).amountCents).toBe(1300);
    expect(quoteSubscriptionPickup(3).amountCents).toBe(1800);
    expect(quoteSubscriptionPickup(4).amountCents).toBe(2200);
    expect(quoteSubscriptionPickup(5).amountCents).toBe(2500);
  });

  it("applies a configurable percent discount, then a flat discount", () => {
    const tenPercent = quoteSubscriptionPickup(2, { percentBps: 1000 });
    expect(tenPercent.subtotalCents).toBe(1300);
    expect(tenPercent.discountCents).toBe(130);
    expect(tenPercent.amountCents).toBe(1170);

    const stacked = quoteSubscriptionPickup(3, { percentBps: 1000, cents: 200 });
    expect(stacked.discountCents).toBe(380);
    expect(stacked.amountCents).toBe(1420);
  });

  it("never discounts below zero", () => {
    expect(quoteSubscriptionPickup(1, { cents: 5000 }).amountCents).toBe(0);
  });

  it("applies prepaid bag credits after the plan discount", () => {
    const quote = quoteSubscriptionPickup(3, { percentBps: 0 }, 2);
    expect(quote.prepaidBagsApplied).toBe(2);
    expect(quote.prepaidCents).toBe(1200);
    expect(quote.amountCents).toBe(600);
  });

  it("prices a prepaid bundle from the same ladder", () => {
    expect(bundlePriceCents(5)).toBe(2500);
    expect(bundlePriceCents(5, { percentBps: 2000 })).toBe(2000);
  });
});
