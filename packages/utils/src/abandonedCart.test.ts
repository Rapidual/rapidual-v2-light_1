import { describe, expect, it } from "vitest";
import { sweepPaymentIntent } from "./abandonedCart";

describe("sweepPaymentIntent", () => {
  it("does not touch a succeeded PaymentIntent", () => {
    expect(sweepPaymentIntent("succeeded")).toBe("leave_succeeded");
  });

  it("does not cancel a PaymentIntent that is already canceled", () => {
    expect(sweepPaymentIntent("canceled")).toBe("already_canceled");
  });

  it("cancels an open PaymentIntent", () => {
    expect(sweepPaymentIntent("requires_payment_method")).toBe("cancel");
    expect(sweepPaymentIntent("requires_confirmation")).toBe("cancel");
  });
});
