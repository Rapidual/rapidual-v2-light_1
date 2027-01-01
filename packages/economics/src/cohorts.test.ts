import { describe, expect, it } from "vitest";
import { PILOT_ZIPS } from "@rapidual/shared";
import { contributionForOrders } from "./contribution.ts";
import { scoreCohorts } from "./cohorts.ts";
import type { CostAssumptions, LaundryOrderFacts } from "./types.ts";

const READY: CostAssumptions = {
  effectiveOn: "2026-12-28",
  washCostPerBagCents: 150,
  stripeFeeBps: 290,
  stripeFeeFixedCents: 30,
  cacCents: 2500,
};

function order(id: string, customerId: string, createdAt: string, zip: string): LaundryOrderFacts {
  return {
    kind: "laundry",
    orderId: id,
    customerId,
    zip,
    createdAt,
    serviceDate: createdAt.slice(0, 10),
    bagCount: 2,
    counted: true,
    amountCents: 1300,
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
}

describe("customer cohorts and ZIP density", () => {
  const orders = [
    order("a1", "c1", "2026-12-28T18:00:00Z", "92660"),
    order("a2", "c1", "2027-01-10T18:00:00Z", "92660"),
    order("b1", "c2", "2026-12-28T18:00:00Z", "92618"),
    order("c1", "c3", "2027-03-20T18:00:00Z", "92604"),
  ];

  it("computes 30/60/90-day repeat rates only for customers old enough to measure", () => {
    const lines = contributionForOrders(orders, READY);
    const report = scoreCohorts({ asOf: "2027-03-31", orders, lines, assumptions: READY });
    const d30 = report.windows.find((window) => window.days === 30)!;
    expect(d30.eligibleCustomers).toBe(2);
    expect(d30.repeatCustomers).toBe(1);
    expect(d30.repeatRate).toBe(0.5);
    expect(report.windows.find((window) => window.days === 90)?.eligibleCustomers).toBe(2);
  });

  it("returns a null repeat rate when nobody has aged into the window", () => {
    const young = [order("n1", "c9", "2027-03-28T18:00:00Z", "92612")];
    const report = scoreCohorts({
      asOf: "2027-03-31",
      orders: young,
      lines: contributionForOrders(young, READY),
      assumptions: READY,
    });
    expect(report.windows.every((window) => window.repeatRate == null)).toBe(true);
    expect(report.missingInputs).toContain("cohort_age");
  });

  it("rolls density across all 21 pilot ZIPs, including zeros", () => {
    const lines = contributionForOrders(orders, READY);
    const report = scoreCohorts({ asOf: "2027-03-31", orders, lines, assumptions: READY });
    expect(report.zipDensity).toHaveLength(21);
    expect(report.zipDensity.map((row) => row.zip)).toEqual([...PILOT_ZIPS]);
    expect(report.zipDensity.find((row) => row.zip === "92660")?.orders).toBe(2);
    expect(report.zipDensity.find((row) => row.zip === "92618")?.orders).toBe(1);
    expect(report.zipDensity.find((row) => row.zip === "92602")?.orders).toBe(0);
  });

  it("computes LTV from known margins and leaves LTV/CAC null when CAC is unset", () => {
    const lines = contributionForOrders(orders, READY);
    const withCac = scoreCohorts({ asOf: "2027-03-31", orders, lines, assumptions: READY });
    expect(withCac.ltvCents).not.toBeNull();
    expect(withCac.cacCents).toBe(2500);
    expect(withCac.ltvToCac).not.toBeNull();

    const noCac = scoreCohorts({
      asOf: "2027-03-31",
      orders,
      lines,
      assumptions: { ...READY, cacCents: null },
    });
    expect(noCac.cacCents).toBeNull();
    expect(noCac.ltvToCac).toBeNull();
    expect(noCac.missingInputs).toContain("cac");
  });

  it("leaves LTV null when any contribution margin is incomplete", () => {
    const lines = contributionForOrders(orders, { ...READY, washCostPerBagCents: null });
    const report = scoreCohorts({ asOf: "2027-03-31", orders, lines, assumptions: READY });
    expect(report.ltvCents).toBeNull();
    expect(report.missingInputs).toContain("contribution_margin");
  });
});
