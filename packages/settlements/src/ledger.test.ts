import { describe, expect, it } from "vitest";
import {
  PayoutLedger,
  assemblePayoutBatch,
  applyBatchToLedger,
  journalBalanced,
  settleDriverTrip,
  settleRetailOrder,
  trialBalance,
} from "./index.ts";

const now = "2026-12-21T18:00:00.000Z";

function retailSplit() {
  return settleRetailOrder({
    orderId: "ord_hold",
    retailerId: "store_1",
    zip: "92660",
    itemsCents: 4000,
    taxCents: 310,
    deliveryCents: 599,
    commissionBps: 1500,
    deliveredAt: "2026-12-21T12:00:00.000Z",
  });
}

describe("double-entry payout ledger", () => {
  it("posts a balanced retail journal and holds the retailer net for 48 hours", () => {
    const ledger = new PayoutLedger();
    const split = retailSplit();
    const entry = ledger.settleRetail(split, { deliveredAt: "2026-12-21T12:00:00.000Z", now });
    expect(journalBalanced(entry.lines)).toBe(true);
    expect(entry.holdReason).toBe("refund_window");
    expect(ledger.payable("retailer", "store_1")).toBe(0);
    expect(ledger.balance("holdback_reserve", "store_1")).toBe(split.netRetailerPayoutCents);
    expect(ledger.balance("tax_payable")).toBe(split.taxPassThroughCents);
    trialBalance(ledger.entries);
  });

  it("releases a refund-window holdback after 48 hours and then pays it", () => {
    const ledger = new PayoutLedger();
    const split = retailSplit();
    ledger.settleRetail(split, { deliveredAt: "2026-12-21T12:00:00.000Z", now });
    expect(ledger.releaseHoldbacks("2026-12-22T12:00:00.000Z")).toHaveLength(0);
    const released = ledger.releaseHoldbacks("2026-12-23T12:00:00.000Z");
    expect(released).toHaveLength(1);
    expect(ledger.payable("retailer", "store_1")).toBe(split.netRetailerPayoutCents);
    expect(ledger.balance("holdback_reserve", "store_1")).toBe(0);

    const batch = assemblePayoutBatch({
      ledger,
      accounts: [{
        payeeKind: "retailer",
        payeeId: "store_1",
        stripeAccountId: "acct_1",
        chargesEnabled: true,
        payoutsEnabled: true,
        detailsSubmitted: true,
      }],
      schedule: "weekly",
      now: "2026-12-28T18:00:00.000Z",
      periodStart: "2026-12-21T08:00:00.000Z",
      periodEnd: "2026-12-28T08:00:00.000Z",
      payees: [{ payeeKind: "retailer", payeeId: "store_1" }],
    });
    expect(batch.items).toHaveLength(1);
    expect(batch.items[0]?.amountCents).toBe(split.netRetailerPayoutCents);
    applyBatchToLedger(ledger, batch, "2026-12-28T18:00:00.000Z");
    expect(ledger.payable("retailer", "store_1")).toBe(0);
    trialBalance(ledger.entries);
  });

  it("keeps a disputed order on hold until the dispute is released", () => {
    const ledger = new PayoutLedger();
    const split = retailSplit();
    ledger.settleRetail(split, { deliveredAt: "2026-12-20T12:00:00.000Z", now, disputed: true });
    expect(ledger.releaseHoldbacks("2026-12-25T12:00:00.000Z")).toHaveLength(0);
    expect(ledger.payable("retailer", "store_1")).toBe(0);
    ledger.releaseDispute("ord_hold", "2026-12-25T12:00:00.000Z");
    expect(ledger.payable("retailer", "store_1")).toBe(split.netRetailerPayoutCents);
  });

  it("records a clawback after a refund and stays idempotent on the source key", () => {
    const ledger = new PayoutLedger();
    const split = settleRetailOrder({
      orderId: "ord_paid",
      retailerId: "store_1",
      zip: "92660",
      itemsCents: 4000,
      taxCents: 310,
      deliveryCents: 599,
      commissionBps: 1500,
      deliveredAt: "2026-12-01T12:00:00.000Z",
    });
    ledger.settleRetail(split, { deliveredAt: "2026-12-01T12:00:00.000Z", now: "2026-12-10T12:00:00.000Z" });
    expect(ledger.payable("retailer", "store_1")).toBe(split.netRetailerPayoutCents);
    const first = ledger.clawback({
      source: "refund:ord_paid",
      payeeKind: "retailer",
      payeeId: "store_1",
      amountCents: split.netRetailerPayoutCents,
      now: "2026-12-11T12:00:00.000Z",
      orderId: "ord_paid",
    });
    const second = ledger.clawback({
      source: "refund:ord_paid",
      payeeKind: "retailer",
      payeeId: "store_1",
      amountCents: split.netRetailerPayoutCents,
      now: "2026-12-11T12:00:00.000Z",
      orderId: "ord_paid",
    });
    expect(second.id).toBe(first.id);
    expect(ledger.payable("retailer", "store_1")).toBe(0);
    trialBalance(ledger.entries);
  });

  it("does not assemble a payout for an account that is not Connect-ready", () => {
    const ledger = new PayoutLedger();
    const split = settleDriverTrip({
      tripId: "trip_1",
      driverId: "drv_1",
      basePayCents: 1200,
      bags: 2,
      stops: 1,
      perBagBonusCents: 25,
      perStopBonusCents: 50,
      tipCents: 300,
      engagedSeconds: 900,
      engagedMeters: 3000,
      year: 2026,
      completedAt: "2026-12-01T12:00:00.000Z",
    });
    ledger.settleDriver(split, { completedAt: "2026-12-01T12:00:00.000Z", now: "2026-12-10T12:00:00.000Z" });
    const batch = assemblePayoutBatch({
      ledger,
      accounts: [{
        payeeKind: "driver",
        payeeId: "drv_1",
        stripeAccountId: "acct_d",
        chargesEnabled: true,
        payoutsEnabled: false,
        detailsSubmitted: true,
      }],
      schedule: "instant",
      now: "2026-12-10T12:00:00.000Z",
      periodStart: "2026-12-10T12:00:00.000Z",
      periodEnd: "2026-12-10T12:00:00.000Z",
      payees: [{ payeeKind: "driver", payeeId: "drv_1" }],
      instantRequestId: "req_1",
    });
    expect(batch.items).toHaveLength(0);
  });
});
