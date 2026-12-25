import { describe, expect, it } from "vitest";
import { guardMessage, overLimit, readPaymentGuard, recoveryFor, staleHoldAction } from "./paymentGuard.ts";

describe("payment guard", () => {
  it("stays off unless enabled is true", () => {
    expect(readPaymentGuard(null).enabled).toBe(false);
    expect(readPaymentGuard({ enabled: false }).enabled).toBe(false);
    expect(readPaymentGuard({ enabled: "true" }).enabled).toBe(false);
    expect(readPaymentGuard({ enabled: true, promo_attempts: 3 }).promoAttempts).toBe(3);
  });

  it("uses the defaults when a limit is missing or not a positive integer", () => {
    expect(readPaymentGuard({ enabled: true, card_failures: 0 }).cardFailures).toBe(5);
    expect(readPaymentGuard({ stale_hold_minutes: 15 }).staleHoldMinutes).toBe(15);
  });

  it("allows the configured count and refuses the next one", () => {
    expect(overLimit(5, 5)).toBe(false);
    expect(overLimit(6, 5)).toBe(true);
  });

  it("asks the customer to finish authentication or use another card", () => {
    expect(recoveryFor("requires_action")).toEqual({ code: "authentication_required", recover: "complete_authentication", retryable: true });
    expect(recoveryFor("requires_payment_method", "card_declined")).toEqual({ code: "card_declined", recover: "use_another_card", retryable: true });
    expect(recoveryFor("requires_capture").recover).toBe("none");
  });

  it("cancels only a hold that is still open", () => {
    expect(staleHoldAction("requires_capture")).toBe("cancel");
    expect(staleHoldAction("canceled")).toBe("already_closed");
    expect(staleHoldAction("succeeded")).toBe("leave");
  });

  it("names each refusal", () => {
    expect(guardMessage("duplicate_order")).toContain("just placed");
  });
});
