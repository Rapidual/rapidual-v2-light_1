import { describe, expect, it } from "vitest";
import {
  allocateByWeight,
  bpsOf,
  clawbackRetailSplit,
  instantPayoutFeeCents,
  settleDriverTrip,
  settleRetailOrder,
  stripeProcessingFeeCents,
} from "./index.ts";

const retail = (over: Partial<Parameters<typeof settleRetailOrder>[0]> = {}) => settleRetailOrder({
  orderId: "ord_1",
  retailerId: "store_1",
  zip: "92660",
  itemsCents: 4000,
  taxCents: 310,
  deliveryCents: 599,
  commissionBps: 1500,
  deliveredAt: "2026-12-20T20:00:00.000Z",
  ...over,
});

describe("integer-cent retail splits", () => {
  it("keeps commission, fee shares, tax, and net on whole cents with no drift", () => {
    const split = retail();
    expect(split.retailerGrossCents).toBe(4000);
    expect(split.commissionCents).toBe(600);
    expect(split.taxPassThroughCents).toBe(310);
    expect(split.customerChargeCents).toBe(4909);
    expect(split.stripeFeeCents).toBe(stripeProcessingFeeCents(4909));
    expect(split.retailerFeeShareCents).toBe(0);
    expect(split.netRetailerPayoutCents).toBe(3400);
    expect(split.commissionCents + split.retailerFeeShareCents + split.netRetailerPayoutCents).toBe(split.retailerGrossCents);
    expect(split.retailerFeeShareCents + split.platformFeeShareCents).toBe(split.stripeFeeCents);
  });

  it("allocates a retailer fee share without losing a cent", () => {
    const split = retail({ retailerFeeShareBps: 5000, itemsCents: 3333, taxCents: 258, deliveryCents: 599 });
    expect(split.retailerFeeShareCents + split.platformFeeShareCents).toBe(split.stripeFeeCents);
    expect(split.commissionCents + split.retailerFeeShareCents + split.netRetailerPayoutCents).toBe(3333);
  });

  it("has zero rounding drift across a sweep of awkward amounts", () => {
    for (let items = 1; items <= 250; items += 1) {
      for (const bps of [0, 1, 15, 1500, 3333, 5000]) {
        const tax = bpsOf(items, 775);
        const split = settleRetailOrder({
          orderId: `o${items}`,
          retailerId: "s",
          zip: "92620",
          itemsCents: items,
          taxCents: tax,
          deliveryCents: 599,
          commissionBps: bps,
          retailerFeeShareBps: items % 2 === 0 ? 2500 : 0,
          deliveredAt: "2026-12-20T20:00:00.000Z",
        });
        expect(Number.isInteger(split.commissionCents)).toBe(true);
        expect(Number.isInteger(split.netRetailerPayoutCents)).toBe(true);
        expect(split.commissionCents + split.retailerFeeShareCents + split.netRetailerPayoutCents).toBe(items);
        expect(split.retailerGrossCents + split.taxPassThroughCents + split.deliveryCents).toBe(split.customerChargeCents);
      }
    }
  });

  it("refuses non-integer cents", () => {
    expect(() => retail({ itemsCents: 10.5 })).toThrow(/integer/);
  });
});

describe("driver earnings", () => {
  it("passes 100% of the customer tip through and adds bag and stop bonuses", () => {
    const split = settleDriverTrip({
      tripId: "trip_1",
      driverId: "drv_1",
      basePayCents: 800,
      bags: 3,
      stops: 2,
      perBagBonusCents: 50,
      perStopBonusCents: 75,
      tipCents: 425,
      engagedSeconds: 600,
      engagedMeters: 2000,
      year: 2026,
      completedAt: "2026-12-20T20:00:00.000Z",
    });
    expect(split.bagBonusCents).toBe(150);
    expect(split.stopBonusCents).toBe(150);
    expect(split.tipCents).toBe(425);
    expect(split.engagedPayCents).toBe(1100);
    expect(split.grossEarningsCents).toBe(split.engagedPayCents + split.prop22AdjustmentCents + 425);
    expect(split.netDriverPayoutCents).toBe(split.grossEarningsCents);
    expect(split.instantPayoutFeeCents).toBe(0);
  });

  it("adds a Prop 22 adjustment when engaged pay is under the floor, and ignores tips", () => {
    const split = settleDriverTrip({
      tripId: "trip_2",
      driverId: "drv_1",
      basePayCents: 100,
      bags: 0,
      stops: 1,
      perBagBonusCents: 0,
      perStopBonusCents: 0,
      tipCents: 2000,
      engagedSeconds: 3600,
      engagedMeters: 16093,
      year: 2026,
      completedAt: "2026-12-20T20:00:00.000Z",
    });
    expect(split.prop22FloorCents).toBeGreaterThan(split.engagedPayCents);
    expect(split.prop22AdjustmentCents).toBe(split.prop22FloorCents - split.engagedPayCents);
    expect(split.grossEarningsCents).toBe(split.engagedPayCents + split.prop22AdjustmentCents + 2000);
  });

  it("deducts the instant-payout fee only when instant is requested", () => {
    const base = {
      tripId: "trip_3",
      driverId: "drv_1",
      basePayCents: 2000,
      bags: 0,
      stops: 1,
      perBagBonusCents: 0,
      perStopBonusCents: 0,
      tipCents: 0,
      engagedSeconds: 60,
      engagedMeters: 100,
      year: 2026,
      completedAt: "2026-12-20T20:00:00.000Z",
    };
    const weekly = settleDriverTrip(base);
    const instant = settleDriverTrip({ ...base, instant: true });
    expect(weekly.instantPayoutFeeCents).toBe(0);
    expect(instant.instantPayoutFeeCents).toBe(instantPayoutFeeCents(instant.grossEarningsCents));
    expect(instant.netDriverPayoutCents).toBe(instant.grossEarningsCents - instant.instantPayoutFeeCents);
  });
});

describe("refund clawbacks", () => {
  it("reverses a full retail settlement to the cent", () => {
    const original = retail();
    const reversed = clawbackRetailSplit(original, original.retailerGrossCents);
    expect(reversed.retailerGrossCents).toBe(-4000);
    expect(reversed.commissionCents).toBe(-600);
    expect(reversed.netRetailerPayoutCents).toBe(-original.netRetailerPayoutCents);
    expect(reversed.taxPassThroughCents).toBe(-310);
  });

  it("splits a partial refund so commission, fee share, and net still sum to the refunded gross", () => {
    const original = retail({ retailerFeeShareBps: 4000, itemsCents: 1999, taxCents: 155 });
    const reversed = clawbackRetailSplit(original, 500);
    expect(reversed.commissionCents + reversed.retailerFeeShareCents + reversed.netRetailerPayoutCents).toBe(-500);
  });
});

describe("allocateByWeight", () => {
  it("always sums to the total", () => {
    expect(allocateByWeight(100, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(100);
    expect(allocateByWeight(1, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(1);
    expect(allocateByWeight(0, [5, 5])).toEqual([0, 0]);
  });
});
