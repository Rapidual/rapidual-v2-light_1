import { describe, expect, it } from "vitest";
import { bagSubtotalCents, bagTierCents } from "@rapidual/utils";
import { contributionForOrder } from "./contribution.ts";
import type { CostAssumptions, LaundryOrderFacts, ShopOrderFacts } from "./types.ts";

const READY: CostAssumptions = {
  effectiveOn: "2026-12-28",
  washCostPerBagCents: 200,
  stripeFeeBps: 290,
  stripeFeeFixedCents: 30,
  cacCents: null,
};

function laundry(bags: number, extra: Partial<LaundryOrderFacts> = {}): LaundryOrderFacts {
  const gross = bagSubtotalCents(bags);
  return {
    kind: "laundry",
    orderId: `bag-${bags}`,
    customerId: "cust-1",
    zip: "92660",
    createdAt: "2026-12-28T18:00:00Z",
    serviceDate: "2026-12-28",
    bagCount: bags,
    counted: true,
    amountCents: gross,
    paid: true,
    promoCode: null,
    tripFeeCents: 0,
    nightFeeCents: 0,
    amountRefundedCents: 0,
    driverPayoutCents: 800,
    prop22FloorCents: 800,
    rewashOf: null,
    claimPayoutCents: 0,
    ...extra,
  };
}

describe("bag ladder contribution margin", () => {
  it.each([
    [1, 700],
    [2, 650],
    [3, 600],
    [4, 550],
    [5, 500],
    [6, 500],
  ] as const)("prices %i bags at %i cents each", (bags, tier) => {
    expect(bagTierCents(bags)).toBe(tier);
    const line = contributionForOrder(laundry(bags), READY);
    const gross = bags * tier;
    const stripe = Math.round((gross * 290) / 10_000) + 30;
    expect(line.bagTierCents).toBe(tier);
    expect(line.grossRevenueCents).toBe(gross);
    expect(line.discountCents).toBe(0);
    expect(line.washCostCents).toBe(200 * bags);
    expect(line.stripeFeeCents).toBe(stripe);
    expect(line.contributionMarginCents).toBe(gross - stripe - 800 - 200 * bags);
    expect(line.missingInputs).toEqual([]);
  });

  it("subtracts a real promo discount from the ladder", () => {
    const line = contributionForOrder(laundry(2, { amountCents: 1105, promoCode: "WELCOME15" }), READY);
    expect(line.grossRevenueCents).toBe(1300);
    expect(line.discountCents).toBe(195);
    expect(line.netRevenueCents).toBe(1105);
  });

  it("adds on-demand trip and night fees to laundry gross", () => {
    const line = contributionForOrder(laundry(2, {
      tripFeeCents: 1499,
      nightFeeCents: 500,
      amountCents: 1300 + 1499 + 500,
    }), READY);
    expect(line.grossRevenueCents).toBe(3299);
    expect(line.discountCents).toBe(0);
  });

  it("adds shop delivery and retailer commission, and leaves tax out of keep", () => {
    const shop: ShopOrderFacts = {
      kind: "shop",
      orderId: "shop-1",
      customerId: "cust-2",
      zip: "92618",
      createdAt: "2026-12-29T18:00:00Z",
      serviceDate: "2026-12-29",
      deliveryCents: 599,
      commissionCents: 600,
      itemsCents: 4000,
      taxCents: 310,
      capturedCents: 4909,
      paid: true,
      amountRefundedCents: 0,
      driverPayoutCents: 800,
      prop22FloorCents: 900,
    };
    const line = contributionForOrder(shop, READY);
    expect(line.grossRevenueCents).toBe(1199);
    expect(line.washCostCents).toBe(0);
    expect(line.prop22AdjustmentCents).toBe(100);
    const stripe = Math.round((4909 * 290) / 10_000) + 30;
    expect(line.contributionMarginCents).toBe(1199 - stripe - 800 - 100);
  });
});

describe("missing cost inputs", () => {
  it("flags unset wash cost and leaves margin null", () => {
    const line = contributionForOrder(laundry(3), { ...READY, washCostPerBagCents: null });
    expect(line.washCostCents).toBeNull();
    expect(line.contributionMarginCents).toBeNull();
    expect(line.missingInputs).toContain("wash_cost_per_bag");
  });

  it("flags unset Stripe fee rate rather than inventing 2.9% + 30¢", () => {
    const line = contributionForOrder(laundry(1), { ...READY, stripeFeeBps: null, stripeFeeFixedCents: null });
    expect(line.stripeFeeCents).toBeNull();
    expect(line.contributionMarginCents).toBeNull();
    expect(line.missingInputs).toContain("stripe_fee_rate");
  });

  it("does not invent a bag count before WashHQ counts", () => {
    const line = contributionForOrder(laundry(2, { counted: false, bagCount: 2, amountCents: null, paid: false }), READY);
    expect(line.grossRevenueCents).toBeNull();
    expect(line.bags).toBeNull();
    expect(line.missingInputs).toContain("washhq_bag_count");
    expect(line.contributionMarginCents).toBeNull();
  });

  it("flags missing driver payout and Prop 22 floor", () => {
    const line = contributionForOrder(laundry(1, { driverPayoutCents: null, prop22FloorCents: null }), READY);
    expect(line.missingInputs).toEqual(expect.arrayContaining(["driver_payout", "prop22_floor"]));
    expect(line.contributionMarginCents).toBeNull();
  });

  it("subtracts a 48-hour refund and a capped claim payout", () => {
    const line = contributionForOrder(laundry(1, {
      amountRefundedCents: 700,
      claimPayoutCents: 12_000,
    }), READY);
    expect(line.refundCents).toBe(700);
    expect(line.claimPayoutCents).toBe(10_000);
    expect(line.contributionMarginCents).toBe(
      700 - (Math.round((700 * 290) / 10_000) + 30) - 800 - 200 - 700 - 10_000,
    );
  });

  it("treats a free rewash as zero revenue and still charges wash cost", () => {
    const line = contributionForOrder(laundry(2, {
      rewashOf: "orig-1",
      amountCents: 0,
      paid: true,
    }), READY);
    expect(line.grossRevenueCents).toBe(0);
    expect(line.washCostCents).toBe(400);
    expect(line.stripeFeeCents).toBe(0);
  });
});
