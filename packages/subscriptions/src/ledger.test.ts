import { describe, expect, it } from "vitest";
import { expireRemaining, ledgerBalance, openBundle, redeemBags, redeemConcurrent, refundBags } from "./ledger.ts";

function opened(bags = 5) {
  const result = openBundle({
    id: "bun-1",
    userId: "user-1",
    bags,
    priceCents: 2500,
    idempotencyKey: "buy-1",
  });
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

describe("prepaid bag ledger atomicity", () => {
  it("credits the purchase and tracks remaining bags", () => {
    const state = opened(5);
    expect(ledgerBalance(state)).toBe(5);
    expect(state.bundle.bagsRemaining).toBe(5);
  });

  it("redeems bags once per idempotency key", () => {
    const first = redeemBags(opened(5), 2, "redeem-a");
    expect(first.ok && ledgerBalance(first.value)).toBe(3);
    if (!first.ok) return;
    const replay = redeemBags(first.value, 2, "redeem-a");
    expect(replay.ok && ledgerBalance(replay.value)).toBe(3);
    expect(replay.ok && replay.value.entries).toHaveLength(2);
  });

  it("refuses a redeem that would overdraw", () => {
    const result = redeemBags(opened(2), 3, "too-many");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("insufficient_bags");
  });

  it("lets only one of two overlapping redeems succeed when the balance cannot cover both", () => {
    const race = redeemConcurrent(opened(3), 2, 2, "r1", "r2");
    expect(race.first.ok).toBe(true);
    expect(race.second.ok).toBe(false);
    expect(ledgerBalance(race.state)).toBe(1);
  });

  it("refunds redeemed bags without exceeding the purchase", () => {
    const redeemed = redeemBags(opened(4), 2, "r");
    if (!redeemed.ok) return;
    const refunded = refundBags(redeemed.value, 2, "refund-1");
    expect(refunded.ok && ledgerBalance(refunded.value)).toBe(4);
    if (!refunded.ok) return;
    const tooMuch = refundBags(refunded.value, 1, "refund-2");
    expect(tooMuch.ok).toBe(false);
  });

  it("expires whatever remains", () => {
    const expired = expireRemaining(opened(3), "exp-1");
    expect(expired.ok && ledgerBalance(expired.value)).toBe(0);
  });

  it("refuses a redeem after the bundle expires", () => {
    const state = openBundle({
      id: "bun-2", userId: "user-1", bags: 2, priceCents: 1300, expiresOn: "2027-01-01", idempotencyKey: "buy-2",
    });
    if (!state.ok) return;
    const result = redeemBags(state.value, 1, "late", null, "2027-01-02");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("bundle_expired");
  });
});
