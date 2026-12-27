import { describe, expect, it } from "vitest";
import { rollupDay, rollupRange } from "./rollups.ts";
import type { CostAssumptions, LaundryOrderFacts, ShopOrderFacts } from "./types.ts";

const READY: CostAssumptions = {
  effectiveOn: "2026-12-28",
  washCostPerBagCents: 200,
  stripeFeeBps: 290,
  stripeFeeFixedCents: 30,
  cacCents: null,
};

const laundry: LaundryOrderFacts = {
  kind: "laundry",
  orderId: "l1",
  customerId: "c1",
  zip: "92660",
  createdAt: "2026-12-28T18:00:00Z",
  serviceDate: "2026-12-28",
  bagCount: 1,
  counted: true,
  amountCents: 700,
  paid: true,
  promoCode: null,
  tripFeeCents: 0,
  nightFeeCents: 0,
  amountRefundedCents: 0,
  driverPayoutCents: 800,
  prop22FloorCents: 800,
  rewashOf: null,
  claimPayoutCents: 0,
};

const shop: ShopOrderFacts = {
  kind: "shop",
  orderId: "s1",
  customerId: "c2",
  zip: "92618",
  createdAt: "2026-12-28T19:00:00Z",
  serviceDate: "2026-12-28",
  deliveryCents: 599,
  commissionCents: 450,
  itemsCents: 3000,
  taxCents: 240,
  capturedCents: 3839,
  paid: true,
  amountRefundedCents: 0,
  driverPayoutCents: 800,
  prop22FloorCents: 800,
};

const sustainability = {
  washhqConfirmed: false,
  washhqLat: 33.6846,
  washhqLng: -117.851,
  telemetryPresent: false,
  matrixSource: null,
  depotPlaceholder: true,
  milesSaved: null,
  co2Kg: null,
} as const;

describe("daily rollups", () => {
  it("counts paid orders, GMV, active ZIPs, and leaves CO2 coming_soon", () => {
    const { rollup } = rollupDay({
      serviceDate: "2026-12-28",
      orders: [laundry, shop],
      assumptions: READY,
      routeDays: [
        { driverKey: "d1", serviceDate: "2026-12-28", laundryStops: 2, retailStops: 1, completedDrops: 3, shiftSeconds: 3600 },
      ],
      sustainability,
    });
    expect(rollup.orders).toBe(2);
    expect(rollup.gmvCents).toBe(700 + 3839);
    expect(rollup.activeZips).toBe(2);
    expect(rollup.combinedRouteShare).toBe(1);
    expect(rollup.co2Status).toBe("coming_soon");
    expect(rollup.co2GramsSaved).toBeNull();
    expect(rollup.contributionMarginCents).not.toBeNull();
  });

  it("leaves the day's margin null when wash cost is unset", () => {
    const { rollup } = rollupDay({
      serviceDate: "2026-12-28",
      orders: [laundry],
      assumptions: { ...READY, washCostPerBagCents: null },
      routeDays: [],
      sustainability,
    });
    expect(rollup.contributionMarginCents).toBeNull();
    expect(rollup.missingInputs).toContain("wash_cost_per_bag");
  });

  it("emits one idempotent row per date in the range", () => {
    const rows = rollupRange({
      from: "2026-12-28",
      to: "2026-12-30",
      orders: [laundry],
      assumptions: READY,
      routeDays: [],
      sustainability,
    });
    expect(rows.map((row) => row.serviceDate)).toEqual(["2026-12-28", "2026-12-29", "2026-12-30"]);
    expect(rows[0]?.orders).toBe(1);
    expect(rows[1]?.orders).toBe(0);
  });
});
