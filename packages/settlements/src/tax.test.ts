import { describe, expect, it } from "vitest";
import {
  OC_COMBINED_TAX_BPS,
  buildPayoutStatement,
  expectedTaxCents,
  jurisdictionForZip,
  necThresholdCents,
  necThresholdCrossed,
  rollup1099Nec,
  salesTaxLiabilityByZip,
  statementToCsv,
  statementToJson,
  PayoutLedger,
  settleRetailOrder,
} from "./index.ts";

describe("California sales-tax liability", () => {
  it("maps every pilot city ZIP to the 7.75% Orange County combined rate", () => {
    expect(jurisdictionForZip("92660")?.jurisdiction).toContain("Newport Beach");
    expect(jurisdictionForZip("92620")?.taxBps).toBe(OC_COMBINED_TAX_BPS);
    expect(expectedTaxCents(4000, "92660")).toBe(310);
  });

  it("rolls taxable sales and collected tax up by ZIP", () => {
    const rows = salesTaxLiabilityByZip([
      { zip: "92660", taxableCents: 4000, taxCents: 310 },
      { zip: "92660", taxableCents: 2000, taxCents: 155 },
      { zip: "92620", taxableCents: 1000, taxCents: 78 },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.zip === "92660")).toMatchObject({ taxableCents: 6000, taxCents: 465, orderCount: 2 });
  });
});

describe("1099-NEC threshold", () => {
  it("is $2,000 for 2026, and was $600 before", () => {
    expect([2025, 2026, 2027].map(necThresholdCents)).toEqual([60_000, 200_000, 200_000]);
    expect([necThresholdCrossed(199_999, 2026), necThresholdCrossed(200_000, 2026), necThresholdCrossed(60_000, 2025)]).toEqual([false, true, true]);
    const rows = rollup1099Nec([
      { driverId: "a", year: 2026, earningsCents: 140_000, tipsCents: 5_000, prop22Cents: 0, paidCents: 145_000 },
      { driverId: "a", year: 2026, earningsCents: 54_000, tipsCents: 1_000, prop22Cents: 500, paidCents: 55_000 },
      { driverId: "b", year: 2026, earningsCents: 50_000, tipsCents: 10_000, prop22Cents: 0, paidCents: 60_000 },
    ]);
    expect(rows.find((row) => row.driverId === "a")).toMatchObject({ paidCents: 200_000, meetsThreshold: true });
    expect(rows.find((row) => row.driverId === "b")?.meetsThreshold).toBe(false);
  });
});

describe("payout statements", () => {
  it("exports a retailer statement as CSV and JSON with matching closing cents", () => {
    const ledger = new PayoutLedger();
    const split = settleRetailOrder({
      orderId: "ord_stmt",
      retailerId: "store_1",
      zip: "92660",
      itemsCents: 4000,
      taxCents: 310,
      deliveryCents: 599,
      commissionBps: 1500,
      deliveredAt: "2026-12-01T12:00:00.000Z",
    });
    ledger.settleRetail(split, { deliveredAt: "2026-12-01T12:00:00.000Z", now: "2026-12-10T12:00:00.000Z" });
    const statement = buildPayoutStatement({
      payeeKind: "retailer",
      payeeId: "store_1",
      periodStart: "2026-12-01T00:00:00.000Z",
      periodEnd: "2026-12-31T23:59:59.000Z",
      entries: ledger.entries,
    });
    expect(statement.creditsCents).toBe(split.netRetailerPayoutCents);
    expect(statement.closingCents).toBe(split.netRetailerPayoutCents);
    expect(statementToCsv(statement)).toContain("closing_cents");
    expect(JSON.parse(statementToJson(statement)).payeeId).toBe("store_1");
  });
});
