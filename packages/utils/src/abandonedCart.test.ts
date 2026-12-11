import { describe, expect, it } from "vitest";
import {
  SWEEP_HTTP_TIMEOUT_MS,
  SWEEP_MARGIN_SECONDS,
  SWEEP_REQUIRES_ACTION_SECONDS,
  isSucceededDuringCancel,
  isUnknownPaymentIntent,
  mapWithConcurrency,
  paymentIntentIsOldEnough,
  requiresActionWindowSeconds,
  sweepPassBudgetMs,
  sweepPaymentIntent,
} from "./abandonedCart";

const NOW = 1_700_000_000;

describe("sweep age", () => {
  it("M1b leaves a PaymentIntent that is 59 minutes 50 seconds old", () => {
    const created = NOW - (59 * 60 + 50);
    expect(paymentIntentIsOldEnough(created, NOW)).toBe(false);
    expect(sweepPaymentIntent("requires_payment_method", created, NOW)).toBe("too_new");
  });

  it("cancels a PaymentIntent once it is 60 minutes old", () => {
    const created = NOW - SWEEP_MARGIN_SECONDS;
    expect(sweepPaymentIntent("requires_payment_method", created, NOW)).toBe("cancel");
  });

  it("M2b uses the new PaymentIntent created time, not the order age", () => {
    const freshPi = NOW - 20;
    expect(sweepPaymentIntent("requires_payment_method", freshPi, NOW)).toBe("too_new");
    const oldPi = NOW - SWEEP_MARGIN_SECONDS - 5;
    expect(sweepPaymentIntent("requires_payment_method", oldPi, NOW)).toBe("cancel");
  });

  it("waits at least six hours for requires_action", () => {
    const fiveHours = NOW - (5 * 60 * 60);
    expect(sweepPaymentIntent("requires_action", fiveHours, NOW)).toBe("too_new");
    expect(sweepPaymentIntent("requires_action", fiveHours, NOW, 60)).toBe("too_new");
    const sixHours = NOW - SWEEP_REQUIRES_ACTION_SECONDS;
    expect(sweepPaymentIntent("requires_action", sixHours, NOW)).toBe("cancel");
    expect(requiresActionWindowSeconds(8 * 60 * 60)).toBe(8 * 60 * 60);
  });

  it("does not log a PaymentIntent that succeeded between list and cancel", () => {
    const created = NOW - SWEEP_MARGIN_SECONDS - 60;
    expect(sweepPaymentIntent("succeeded", created, NOW)).toBe("leave_succeeded");
    expect(isSucceededDuringCancel(new Error("You cannot cancel this PaymentIntent because it has a status of succeeded"))).toBe(true);
    expect(isSucceededDuringCancel(new Error("network down"))).toBe(false);
  });

  it("recognizes an unknown PaymentIntent", () => {
    expect(isUnknownPaymentIntent(new Error("No such payment_intent: pi_missing"))).toBe(true);
    expect(isUnknownPaymentIntent(new Error("resource_missing"))).toBe(true);
    expect(isUnknownPaymentIntent(new Error("network down"))).toBe(false);
  });

  it("finishes a full batch inside the pg_net timeout", () => {
    expect(sweepPassBudgetMs()).toBeLessThan(SWEEP_HTTP_TIMEOUT_MS);
    expect(sweepPassBudgetMs(50, 1, 330)).toBeGreaterThan(5_000);
  });

  it("caps Stripe calls at the concurrency limit", async () => {
    let active = 0;
    let max = 0;
    await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7, 8], 4, async () => {
      active += 1;
      max = Math.max(max, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
    });
    expect(max).toBeLessThanOrEqual(4);
    expect(max).toBeGreaterThan(1);
  });
});
