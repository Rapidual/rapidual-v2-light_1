import { describe, expect, it } from "vitest";
import {
  confirmModeAfterAuthenticationFailure,
  openLaundryAuthentication,
  payOrderIfCancelSucceeded,
  stripeUnavailable,
  sweepPaymentIntent,
} from "./charges.ts";
import { decideClaimedExit } from "./laundryLedger.ts";

const failure = {
  intentId: "pi_3ds",
  intentStatus: "requires_payment_method",
  errorCode: "payment_intent_authentication_failure",
  holdsEnabled: true,
} as const;

describe("mutant: payment_intent_authentication_failure is not a hold", () => {
  it("the decline decision cancels and does not hold", () => {
    expect(decideClaimedExit(failure)).toEqual({
      status: "failed",
      cancelIntent: true,
      reportError: true,
      reason: "payment_intent_authentication_failure",
    });
    expect(openLaundryAuthentication({
      holdsEnabled: true,
      status: "requires_payment_method",
      errorCode: "payment_intent_authentication_failure",
    })).toBe(false);
    expect(sweepPaymentIntent({
      status: "requires_payment_method",
      attempted: true,
      errorCode: "payment_intent_authentication_failure",
      holdsEnabled: true,
    })).toBe("failed");
  });

  it("an owner retry confirms on-session; a cron tick only declines", () => {
    expect(confirmModeAfterAuthenticationFailure({
      failedAuthentication: true,
      ownerRetry: true,
    })).toBe("on_session");
    expect(confirmModeAfterAuthenticationFailure({
      failedAuthentication: true,
      ownerRetry: false,
    })).toBe("decline_only");
    expect(confirmModeAfterAuthenticationFailure({
      failedAuthentication: false,
      ownerRetry: true,
    })).toBe("off_session");
  });
});

describe("cancel loses to a success", () => {
  it("finishes the order on the first call and a replay finishes the same PaymentIntent", async () => {
    const finished: string[] = [];
    const finish = async () => {
      finished.push("pi_3ds");
      return null;
    };
    expect(await payOrderIfCancelSucceeded({ cancelResult: "succeeded", finish })).toBe("paid");
    expect(await payOrderIfCancelSucceeded({ cancelResult: "succeeded", finish })).toBe("paid");
    expect(finished).toEqual(["pi_3ds", "pi_3ds"]);
    expect(await payOrderIfCancelSucceeded({
      cancelResult: "canceled",
      finish: async () => {
        throw new Error("a canceled intent is not finished");
      },
    })).toBe("not_succeeded");
  });
});

describe("a failed challenge does not page and a Stripe 5xx does", () => {
  it("classifies the provider status", () => {
    expect(stripeUnavailable({ statusCode: 500 })).toBe(true);
    expect(stripeUnavailable({ statusCode: 402 })).toBe(false);
    expect(stripeUnavailable(new Error("card declined"))).toBe(false);
  });
});

