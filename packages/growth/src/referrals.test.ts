import { describe, expect, it } from "vitest";
import {
  awardReferralCredits,
  checkReferralRedemption,
  generateReferralCode,
  ledgerBalanceCents,
  normalizeReferralCode,
  referralShareUrl,
} from "./referrals.ts";

const codes = [
  { userId: "referrer", code: "ABC234" },
  { userId: "referee", code: "XYZ789" },
];

describe("referral codes", () => {
  it("normalizes a typed code and builds the share URL", () => {
    expect(normalizeReferralCode(" abc234 ")).toBe("ABC234");
    expect(referralShareUrl("abc234")).toBe("https://rapidual.com/r/ABC234");
    expect(normalizeReferralCode("nope")).toBeNull();
    expect(normalizeReferralCode("ABC10O")).toBeNull();
  });

  it("generates a six-character code from the unambiguous alphabet", () => {
    const code = generateReferralCode(() => Uint8Array.from([0, 1, 2, 3, 4, 5]));
    expect(code).toHaveLength(6);
    expect(normalizeReferralCode(code)).toBe(code);
  });
});

describe("referral anti-abuse", () => {
  it("accepts a first redemption by a new customer", () => {
    const check = checkReferralRedemption({
      refereeId: "referee",
      code: "abc234",
      codes,
      existing: null,
      refereeCompletedOrders: 0,
    });
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.referrerId).toBe("referrer");
    expect(check.giveCents).toBe(1000);
    expect(check.getCents).toBe(1000);
  });

  it("refuses a self-referral", () => {
    const check = checkReferralRedemption({
      refereeId: "referrer",
      code: "ABC234",
      codes,
      existing: null,
      refereeCompletedOrders: 0,
    });
    expect(check).toMatchObject({ ok: false, code: "self" });
  });

  it("allows only one redemption per new customer", () => {
    const check = checkReferralRedemption({
      refereeId: "referee",
      code: "ABC234",
      codes,
      existing: { refereeId: "referee", referrerId: "referrer", code: "ABC234", status: "pending" },
      refereeCompletedOrders: 0,
    });
    expect(check).toMatchObject({ ok: false, code: "already_redeemed" });
  });

  it("refuses a code after a completed order", () => {
    const check = checkReferralRedemption({
      refereeId: "referee",
      code: "ABC234",
      codes,
      existing: null,
      refereeCompletedOrders: 1,
    });
    expect(check).toMatchObject({ ok: false, code: "not_new" });
  });

  it("refuses an unknown code", () => {
    expect(checkReferralRedemption({
      refereeId: "referee",
      code: "ZZZZZZ",
      codes,
      existing: null,
      refereeCompletedOrders: 0,
    })).toMatchObject({ ok: false, code: "unknown_code" });
  });
});

describe("credit unlock", () => {
  const pending = { refereeId: "referee", referrerId: "referrer", code: "ABC234", status: "pending" as const };

  it("awards $10 give and $10 get on the first completed order", () => {
    const award = awardReferralCredits({
      redemption: pending,
      refereeId: "referee",
      orderId: "ord-1",
      orderCompleted: true,
      refereeCompletedOrdersIncludingThis: 1,
    });
    expect(award.ok).toBe(true);
    if (!award.ok) return;
    expect(award.alreadyUnlocked).toBe(false);
    expect(award.awards).toEqual([
      { userId: "referee", cents: 1000, reason: "referral_give", idempotencyKey: "referral_give:referee:ord-1" },
      { userId: "referrer", cents: 1000, reason: "referral_get", idempotencyKey: "referral_get:referrer:ord-1" },
    ]);
    expect(ledgerBalanceCents(award.awards)).toBe(2000);
  });

  it("does not unlock before the order is complete", () => {
    expect(awardReferralCredits({
      redemption: pending,
      refereeId: "referee",
      orderId: "ord-1",
      orderCompleted: false,
      refereeCompletedOrdersIncludingThis: 0,
    })).toMatchObject({ ok: false, code: "not_completed" });
  });

  it("is idempotent after unlock", () => {
    const award = awardReferralCredits({
      redemption: { ...pending, status: "unlocked" },
      refereeId: "referee",
      orderId: "ord-1",
      orderCompleted: true,
      refereeCompletedOrdersIncludingThis: 1,
    });
    expect(award).toMatchObject({ ok: true, alreadyUnlocked: true, awards: [] });
  });
});
