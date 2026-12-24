import { describe, expect, it } from "vitest";
import {
  SWEEP_HTTP_TIMEOUT_MS,
  SWEEP_MARGIN_SECONDS,
  SWEEP_REQUIRES_ACTION_SECONDS,
  SWEEP_BATCH_LIMIT,
  SWEEP_STRIPE_CONCURRENCY,
  UNKNOWN_SWEEP_GIVE_UP_ATTEMPTS,
  UNKNOWN_SWEEP_GIVE_UP_SECONDS,
  accountProbeMatches,
  isSucceededDuringCancel,
  isUnknownPaymentIntent,
  mapWithConcurrency,
  paymentIntentIsOldEnough,
  requiresActionWindowSeconds,
  sweepGiveUpsAllowed,
  sweepPassBudgetMs,
  sweepPaymentIntent,
  unknownSweepShouldCancel,
} from "./abandonedCart.ts";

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
    expect(SWEEP_BATCH_LIMIT).toBe(24);
    expect(SWEEP_STRIPE_CONCURRENCY).toBe(6);
    expect(sweepPassBudgetMs()).toBe(4 * 400);
    expect(sweepPassBudgetMs()).toBeLessThan(SWEEP_HTTP_TIMEOUT_MS);
    expect(sweepPassBudgetMs(50, 1, 330)).toBeGreaterThan(5_000);
  });

  it("cancels an unknown PaymentIntent after six misses across two hours", () => {
    const since = NOW - UNKNOWN_SWEEP_GIVE_UP_SECONDS;
    expect(unknownSweepShouldCancel(UNKNOWN_SWEEP_GIVE_UP_ATTEMPTS, since, NOW)).toBe(true);
    expect(unknownSweepShouldCancel(UNKNOWN_SWEEP_GIVE_UP_ATTEMPTS - 1, since, NOW)).toBe(false);
    expect(unknownSweepShouldCancel(UNKNOWN_SWEEP_GIVE_UP_ATTEMPTS, NOW - 90 * 60, NOW)).toBe(false);
  });

  it("caps Stripe calls at the concurrency limit", async () => {
    let active = 0;
    let max = 0;
    const items = Array.from({ length: SWEEP_BATCH_LIMIT }, (_, index) => index);
    await mapWithConcurrency(items, SWEEP_STRIPE_CONCURRENCY, async () => {
      active += 1;
      max = Math.max(max, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
    });
    expect(max).toBeLessThanOrEqual(SWEEP_STRIPE_CONCURRENCY);
    expect(max).toBeGreaterThan(1);
  });
});

describe("sweep give-up circuit breaker", () => {
  it("skips give-ups when most retrieves miss or the account probe fails", () => {
    expect(sweepGiveUpsAllowed({ retrieves: 5, misses: 4, probeOk: true })).toBe(false);
    expect(sweepGiveUpsAllowed({ retrieves: 2, misses: 2, probeOk: true })).toBe(false);
    expect(sweepGiveUpsAllowed({ retrieves: 1, misses: 1, probeOk: false })).toBe(false);
  });

  it("still allows a normal give-up when the probe works and misses are not most of the pass", () => {
    expect(sweepGiveUpsAllowed({ retrieves: 1, misses: 1, probeOk: true })).toBe(true);
    expect(sweepGiveUpsAllowed({ retrieves: 6, misses: 1, probeOk: true })).toBe(true);
    expect(sweepGiveUpsAllowed({ retrieves: 4, misses: 2, probeOk: true })).toBe(true);
  });

  it("does not trip the breaker on a one-order pass", () => {
    expect(sweepGiveUpsAllowed({ retrieves: 1, misses: 1, probeOk: true })).toBe(true);
  });

  it("accepts another Stripe account unless STRIPE_ACCOUNT_ID is set", () => {
    expect(accountProbeMatches("acct_other", "")).toBe(true);
    expect(accountProbeMatches("acct_other", null)).toBe(true);
    expect(accountProbeMatches("acct_other", "acct_expected")).toBe(false);
    expect(accountProbeMatches("acct_expected", "acct_expected")).toBe(true);
  });
});
