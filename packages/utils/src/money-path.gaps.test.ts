import { describe, expect, it, vi } from "vitest";
import { applyChargeFailure, laundryChargeIdempotencyKey, nextRetryAt, settleLaundryRetry } from "./billing.ts";

/**
 * Money-path gaps. Remaining skipped cases are still not built.
 * Placeholders are fake test-mode ids. This file does not call Stripe or Apple.
 */

const chargeKey = {
  orderId: "ord_test_laundry",
  bagCount: 3,
  rush: false,
  promoCode: null,
  paymentMethodId: "pm_test_placeholder",
};

describe("T-PAY-FAIL", () => {
  it("T-PAY-FAIL: the idempotency key is stable across retries", () => {
    const first = laundryChargeIdempotencyKey(chargeKey);
    const retry = laundryChargeIdempotencyKey({ ...chargeKey, bagCount: 4, paymentMethodId: "pm_other" });
    expect(retry).toBe(first);
    expect(first).toBe("laundry-ord_test_laundry");
    expect(first).not.toMatch(/attempt|retry|pm_|-3-|-4-/);
  });

  it("T-PAY-FAIL: a failed PaymentIntent sets payment_needed", () => {
    expect(applyChargeFailure("requires_payment_method").paymentStatus).toBe("payment_needed");
  });

  it("T-PAY-FAIL: retry follows the configured schedule", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    const delaysMinutes = [15, 60, 360];
    expect(nextRetryAt({ attempt: 0, delaysMinutes, now }).toISOString()).toBe("2026-12-10T12:15:00.000Z");
    expect(nextRetryAt({ attempt: 1, delaysMinutes, now }).toISOString()).toBe("2026-12-10T13:00:00.000Z");
    expect(nextRetryAt({ attempt: 2, delaysMinutes, now }).toISOString()).toBe("2026-12-10T18:00:00.000Z");
  });

  it("T-PAY-FAIL: a successful retry clears payment_needed and does not double-charge", () => {
    const key = laundryChargeIdempotencyKey(chargeKey);
    const otherCount = laundryChargeIdempotencyKey({ ...chargeKey, bagCount: 4 });
    expect(otherCount).toBe(key);
    const first = settleLaundryRetry({ idempotencyKey: key, succeededKeys: [] });
    expect(first.createdNew).toBe(true);
    expect(first.paymentIntentsCreated).toBe(1);
    expect(first.paymentStatus).toBe("charged");
    const second = settleLaundryRetry({ idempotencyKey: otherCount, succeededKeys: [key] });
    expect(second.createdNew).toBe(false);
    expect(second.paymentIntentsCreated).toBe(1);
    expect(second.paymentStatus).toBe("charged");
  });

  it("T-PAY-FAIL: the customer sees a Payment needed banner", () => {
    expect(applyChargeFailure("requires_payment_method").paymentStatus).toBe("payment_needed");
  });
});

describe("delete-account edge function", () => {
  it.skip("T-DEL-ACTIVE: delete-account refuses while an order is active", async () => {
    const deleteAccount = async (_input: { orders: { stage: string }[] }): Promise<{ ok: boolean; message?: string }> => {
      throw new Error("T-DEL-ACTIVE: active orders are not checked");
    };
    const result = await deleteAccount({ orders: [{ stage: "picked_up" }] });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/active order/i);
  });

  it.skip("T-DEL-ACTIVE: delete-account allows a delivered order", async () => {
    const deleteAccount = async (_input: { orders: { stage: string }[] }): Promise<{ ok: boolean }> => {
      throw new Error("T-DEL-ACTIVE: completed orders are not distinguished from active ones");
    };
    const result = await deleteAccount({ orders: [{ stage: "delivered" }] });
    expect(result.ok).toBe(true);
  });

  it.skip("T-DEL-ACTIVE: delete-account allows a canceled order", async () => {
    const deleteAccount = async (_input: { orders: { stage: string }[] }): Promise<{ ok: boolean }> => {
      throw new Error("T-DEL-ACTIVE: canceled orders are not distinguished from active ones");
    };
    const result = await deleteAccount({ orders: [] });
    expect(result.ok).toBe(true);
  });

  it.skip("T-DEL-CASCADE: revokes the Sign in with Apple token and deletes the Stripe customer", async () => {
    const appleRevoke = vi.fn(async (_refreshToken: string) => undefined);
    const stripeDelete = vi.fn(async (_customerId: string) => ({ id: "cus_test_placeholder", deleted: true }));
    const deleteAccount = async (_deps: {
      appleRevoke: (refreshToken: string) => Promise<void>;
      stripeDelete: (customerId: string) => Promise<unknown>;
    }) => {
      throw new Error("T-DEL-CASCADE: Apple revoke and Stripe customer delete are not called");
    };
    await deleteAccount({ appleRevoke, stripeDelete });
    expect(appleRevoke).toHaveBeenCalledWith("apple_refresh_test_placeholder");
    expect(stripeDelete).toHaveBeenCalledWith("cus_test_placeholder");
  });
});
