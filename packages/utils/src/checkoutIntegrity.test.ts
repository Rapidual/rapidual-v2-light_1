import { describe, expect, it } from "vitest";
import { bagTierCents, quoteLaundryCharge } from "./billing.ts";
import {
  checkoutIntegrityEnabled,
  clientMoneyFields,
  laundryAmountUpdateIdempotencyKey,
  laundrySetupIdempotencyKey,
} from "./checkoutIntegrity.ts";

describe("checkoutIntegrityEnabled", () => {
  it("is off unless enabled is exactly true", () => {
    expect(checkoutIntegrityEnabled(undefined)).toBe(false);
    expect(checkoutIntegrityEnabled(null)).toBe(false);
    expect(checkoutIntegrityEnabled({})).toBe(false);
    expect(checkoutIntegrityEnabled({ enabled: false })).toBe(false);
    expect(checkoutIntegrityEnabled({ enabled: "true" })).toBe(false);
    expect(checkoutIntegrityEnabled({ enabled: true })).toBe(true);
  });
});

describe("laundry bag ladder cents", () => {
  it("is $7 / $6.50 / $6 / $5.50 / $5 for 1 / 2 / 3 / 4 / 5+ bags", () => {
    expect(bagTierCents(1)).toBe(700);
    expect(bagTierCents(2)).toBe(650);
    expect(bagTierCents(3)).toBe(600);
    expect(bagTierCents(4)).toBe(550);
    expect(bagTierCents(5)).toBe(500);
    expect(bagTierCents(12)).toBe(500);
    expect(quoteLaundryCharge(1).amountCents).toBe(700);
    expect(quoteLaundryCharge(2).amountCents).toBe(1300);
    expect(quoteLaundryCharge(3).amountCents).toBe(1800);
    expect(quoteLaundryCharge(4).amountCents).toBe(2200);
    expect(quoteLaundryCharge(5).amountCents).toBe(2500);
  });
});

describe("idempotency keys", () => {
  it("reuses the setup key for the same order, customer, and status", () => {
    const first = laundrySetupIdempotencyKey({ orderId: "ord", userId: "user", paymentStatus: "unpaid" });
    const again = laundrySetupIdempotencyKey({ orderId: "ord", userId: "user", paymentStatus: "unpaid" });
    const later = laundrySetupIdempotencyKey({ orderId: "ord", userId: "user", paymentStatus: "payment_needed" });
    expect(again).toBe(first);
    expect(later).not.toBe(first);
    expect(first).toBe("laundry-setup-ord-user-unpaid");
  });

  it("ties an amount update to the intent and the server cents", () => {
    expect(laundryAmountUpdateIdempotencyKey({ orderId: "ord", intentId: "pi_1", amountCents: 1800 }))
      .toBe("laundry-amount-ord-pi_1-1800");
  });
});

describe("clientMoneyFields", () => {
  it("names money the client tried to set, and leaves seenCents alone", () => {
    expect(clientMoneyFields({ seenCents: 1800, bags: 3 })).toEqual([]);
    expect(clientMoneyFields({ amountCents: 1, totalCents: 1 })).toEqual(["amountCents", "totalCents"]);
  });
});
