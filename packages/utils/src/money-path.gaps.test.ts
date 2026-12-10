import { describe, expect, it, vi } from "vitest";
import { laundryChargeIdempotencyKey } from "./billing";

/**
 * Money-path gaps. Skipped and todo cases are the contract that is not built yet.
 * They are tagged with the test ids from the QA follow-up.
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
  it("T-PAY-FAIL: the same inputs reuse one idempotency key", () => {
    const first = laundryChargeIdempotencyKey(chargeKey);
    const retry = laundryChargeIdempotencyKey({ ...chargeKey });
    expect(retry).toBe(first);
    expect(first).not.toMatch(/attempt/i);
  });

  it.skip("B-3: the idempotency key does not contain rush or std", () => {
    // laundryChargeIdempotencyKey embeds rush/std, so those two calls are different Stripe keys.
    const standard = laundryChargeIdempotencyKey({ ...chargeKey, rush: false });
    const rush = laundryChargeIdempotencyKey({ ...chargeKey, rush: true });
    expect(standard).toBe(rush);
    expect(standard).not.toMatch(/rush|std/);
  });

  it.skip("T-PAY-FAIL: a failed PaymentIntent sets payment_needed", () => {
    // Gap: stripe-record-bag-count writes payment_status "failed".
    // orders.payment_status does not allow "payment_needed" (see 0009_payment_return.sql).
    const applyFailure = (_paymentIntentStatus: string): { paymentStatus: string } => {
      throw new Error("T-PAY-FAIL: failed charges are stored as failed, not payment_needed");
    };
    expect(applyFailure("requires_payment_method").paymentStatus).toBe("payment_needed");
  });

  it.skip("T-PAY-FAIL: retry follows the configured schedule", () => {
    // Gap: there is no retry policy. Delays below are the contract, not a hardcoded loop.
    const nextRetryAt = (_input: { attempt: number; delaysMinutes: number[]; now: Date }): Date => {
      throw new Error("T-PAY-FAIL: retry schedule is not configurable");
    };
    const now = new Date("2026-12-10T12:00:00Z");
    const delaysMinutes = [15, 60, 360];
    expect(nextRetryAt({ attempt: 0, delaysMinutes, now }).toISOString()).toBe("2026-12-10T12:15:00.000Z");
    expect(nextRetryAt({ attempt: 1, delaysMinutes, now }).toISOString()).toBe("2026-12-10T13:00:00.000Z");
    expect(nextRetryAt({ attempt: 2, delaysMinutes, now }).toISOString()).toBe("2026-12-10T18:00:00.000Z");
  });

  it.skip("T-PAY-FAIL: a successful retry clears payment_needed and does not double-charge", () => {
    // Gap: nothing replays a payment_needed order. The key from the passing test
    // above is what the retry must send again so Stripe returns the original PaymentIntent.
    const key = laundryChargeIdempotencyKey(chargeKey);
    const retryCharge = (_input: { idempotencyKey: string }): { paymentIntentsCreated: number; paymentStatus: string; idempotencyKey: string } => {
      throw new Error("T-PAY-FAIL: retry does not clear payment_needed");
    };
    const result = retryCharge({ idempotencyKey: key });
    expect(result.idempotencyKey).toBe(key);
    expect(result.paymentIntentsCreated).toBe(1);
    expect(result.paymentStatus).toBe("charged");
  });

  it.todo("T-PAY-FAIL: the customer sees a Payment needed banner");
});

describe("delete-account edge function", () => {
  it.skip("T-DEL-ACTIVE: delete-account refuses while an order is active", async () => {
    // Gap: supabase/functions/delete-account/index.ts deletes the auth user
    // without reading orders. Active means not delivered and not canceled.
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
    // Gap: the function calls auth.admin.deleteUser and returns.
    // It does not revoke the Apple token or delete the Stripe customer.
    // Mocks only. cus_test_placeholder is not a live customer.
    const appleRevoke = vi.fn(async (_refreshToken: string) => {});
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
