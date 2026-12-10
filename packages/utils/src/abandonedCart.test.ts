import { describe, expect, it } from "vitest";
import { SWEEP_MARGIN_SECONDS, isUnknownPaymentIntent, paymentIntentIsOldEnough, sweepPaymentIntent } from "./abandonedCart";

const NOW = 1_700_000_000;

describe("sweep age", () => {
  it("M1b leaves a PaymentIntent that is 29 minutes 50 seconds old", () => {
    const created = NOW - (29 * 60 + 50);
    expect(paymentIntentIsOldEnough(created, NOW)).toBe(false);
    expect(sweepPaymentIntent("requires_payment_method", created, NOW)).toBe("too_new");
  });

  it("M2b uses the new PaymentIntent created time, not the order age", () => {
    const freshPi = NOW - 20;
    expect(sweepPaymentIntent("requires_payment_method", freshPi, NOW)).toBe("too_new");
    const oldPi = NOW - SWEEP_MARGIN_SECONDS - 5;
    expect(sweepPaymentIntent("requires_payment_method", oldPi, NOW)).toBe("cancel");
  });

  it("does not log a PaymentIntent that succeeded between list and cancel", () => {
    const created = NOW - SWEEP_MARGIN_SECONDS - 60;
    expect(sweepPaymentIntent("succeeded", created, NOW)).toBe("leave_succeeded");
  });

  it("recognizes an unknown PaymentIntent", () => {
    expect(isUnknownPaymentIntent(new Error("No such payment_intent: pi_missing"))).toBe(true);
    expect(isUnknownPaymentIntent(new Error("resource_missing"))).toBe(true);
    expect(isUnknownPaymentIntent(new Error("network down"))).toBe(false);
  });
});
