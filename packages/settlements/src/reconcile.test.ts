import { describe, expect, it } from "vitest";
import { reconcileStripeBalance } from "./index.ts";

describe("daily Stripe balance reconciliation", () => {
  it("matches equal transfer totals and reports a clean run", () => {
    const report = reconcileStripeBalance({
      runId: "run_1",
      asOf: "2026-12-26T08:00:00.000Z",
      internal: [{ id: "p1", kind: "transfer", amountCents: 3400, stripeId: "tr_1" }],
      stripe: [{ id: "txn_1", type: "transfer", amountCents: -3400, feeCents: 0, netCents: -3400, sourceId: "tr_1", createdAt: "2026-12-26T07:00:00.000Z" }],
    });
    expect(report.balanced).toBe(true);
    expect(report.matched).toBe(1);
    expect(report.discrepancies).toEqual([]);
  });

  it("flags a one-cent discrepancy", () => {
    const report = reconcileStripeBalance({
      runId: "run_2",
      asOf: "2026-12-26T08:00:00.000Z",
      internal: [{ id: "p1", kind: "transfer", amountCents: 3400, stripeId: "tr_1" }],
      stripe: [{ id: "txn_1", type: "transfer", amountCents: -3399, feeCents: 0, netCents: -3399, sourceId: "tr_1", createdAt: "2026-12-26T07:00:00.000Z" }],
    });
    expect(report.balanced).toBe(false);
    expect(report.discrepancies[0]?.kind).toBe("penny");
  });

  it("flags a missing transfer, an unexpected refund, and an unexpected dispute", () => {
    const report = reconcileStripeBalance({
      runId: "run_3",
      asOf: "2026-12-26T08:00:00.000Z",
      internal: [{ id: "p1", kind: "transfer", amountCents: 3400, stripeId: "tr_missing" }],
      stripe: [
        { id: "txn_r", type: "refund", amountCents: -500, feeCents: 0, netCents: -500, sourceId: "re_1", createdAt: "2026-12-26T07:00:00.000Z" },
        { id: "txn_d", type: "dispute", amountCents: -1200, feeCents: 1500, netCents: -2700, sourceId: "dp_1", createdAt: "2026-12-26T07:10:00.000Z" },
      ],
    });
    const kinds = report.discrepancies.map((row) => row.kind).sort();
    expect(kinds).toEqual(["missing_transfer", "unexpected_dispute", "unexpected_refund"]);
  });
});
