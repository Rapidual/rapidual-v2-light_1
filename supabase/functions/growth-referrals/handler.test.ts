import { describe, expect, it } from "vitest";
import { handleGrowthReferrals, type GrowthStore } from "./handler.ts";
import type { ReferralCodeRow, ReferralRedemptionRow } from "../../../packages/growth/src/index.ts";

function memoryStore(init?: { flag?: boolean }): GrowthStore & {
  codes: ReferralCodeRow[];
  redemptions: ReferralRedemptionRow[];
  ledger: { userId: string; cents: number; key: string }[];
  reviews: unknown[];
  orders: { id: string; userId: string; stage: string; paid: boolean }[];
} {
  const state = {
    flag: init?.flag ?? true,
    codes: [] as ReferralCodeRow[],
    redemptions: [] as ReferralRedemptionRow[],
    ledger: [] as { userId: string; cents: number; key: string }[],
    reviews: [] as unknown[],
    orders: [] as { id: string; userId: string; stage: string; paid: boolean }[],
  };
  return {
    ...state,
    flagOn: async () => state.flag,
    getCode: async (userId) => state.codes.find((c) => c.userId === userId) ?? null,
    insertCode: async (userId, code) => {
      if (state.codes.some((c) => c.userId === userId || c.code === code)) return null;
      const row = { userId, code };
      state.codes.push(row);
      return row;
    },
    listCodes: async () => state.codes,
    getRedemption: async (refereeId) => state.redemptions.find((r) => r.refereeId === refereeId) ?? null,
    insertRedemption: async (row) => {
      const existing = state.redemptions.find((r) => r.refereeId === row.refereeId);
      if (existing) return existing;
      const saved: ReferralRedemptionRow = { refereeId: row.refereeId, referrerId: row.referrerId, code: row.code, status: "pending" };
      state.redemptions.push(saved);
      return saved;
    },
    completedOrderCount: async (userId) => state.orders.filter((o) => o.userId === userId && o.stage === "delivered" && o.paid).length,
    getOrder: async (orderId) => state.orders.find((o) => o.id === orderId) ?? null,
    unlockRedemption: async (refereeId) => {
      const row = state.redemptions.find((r) => r.refereeId === refereeId);
      if (row) row.status = "unlocked";
    },
    insertLedger: async (row) => {
      if (state.ledger.some((e) => e.key === row.idempotencyKey)) return "duplicate";
      state.ledger.push({ userId: row.userId, cents: row.cents, key: row.idempotencyKey });
      return "inserted";
    },
    ledgerFor: async (userId) => state.ledger.filter((e) => e.userId === userId).map((e) => ({ cents: e.cents })),
    saveReview: async (row) => {
      state.reviews.push(row);
      return "inserted";
    },
    randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => i + 1),
  };
}

describe("growth-referrals handler", () => {
  it("refuses when the flag is off", async () => {
    const store = memoryStore({ flag: false });
    const result = await handleGrowthReferrals({ id: "u1" }, { action: "code" }, store);
    expect(result.status).toBe(403);
    expect(result.body.code).toBe("off");
  });

  it("makes one code and returns the share URL", async () => {
    const store = memoryStore();
    const first = await handleGrowthReferrals({ id: "u1" }, { action: "code" }, store);
    const second = await handleGrowthReferrals({ id: "u1" }, { action: "code" }, store);
    expect(first.body.ok).toBe(true);
    expect(first.body.code).toBe(second.body.code);
    expect(String(first.body.url)).toMatch(/^https:\/\/rapidual.com\/r\/[A-HJKMNP-Z2-9]{6}$/);
    expect(store.codes).toHaveLength(1);
  });

  it("redeems once and unlocks credit on the first completed order", async () => {
    const store = memoryStore();
    await handleGrowthReferrals({ id: "referrer" }, { action: "code" }, store);
    const code = store.codes[0]!.code;
    const redeem = await handleGrowthReferrals({ id: "referee" }, { action: "redeem", code }, store);
    expect(redeem.body.ok).toBe(true);
    const again = await handleGrowthReferrals({ id: "referee" }, { action: "redeem", code }, store);
    expect(again.body.code).toBe("already_redeemed");

    store.orders.push({ id: "ord-1", userId: "referee", stage: "delivered", paid: true });
    const award = await handleGrowthReferrals({ id: "referee" }, { action: "award", orderId: "ord-1" }, store);
    expect(award.body.ok).toBe(true);
    expect(store.ledger).toHaveLength(2);
    const replay = await handleGrowthReferrals({ id: "referee" }, { action: "award", orderId: "ord-1" }, store);
    expect(replay.body.alreadyUnlocked).toBe(true);
    expect(store.ledger).toHaveLength(2);
  });

  it("routes a 5-star review to the App Store and a 3-star review to support", async () => {
    const store = memoryStore();
    store.orders.push({ id: "ord-1", userId: "u1", stage: "delivered", paid: true });
    const five = await handleGrowthReferrals({ id: "u1" }, { action: "review", orderId: "ord-1", stars: 5 }, store);
    expect(five.body).toMatchObject({ route: "app_store", promptAppStore: true });
    const three = await handleGrowthReferrals({ id: "u1" }, { action: "review", orderId: "ord-1", stars: 3, issueReport: "Late bags" }, store);
    expect(three.body).toMatchObject({ route: "support", promptAppStore: false, supportEmail: "thomas@rapidual.com" });
  });
});
