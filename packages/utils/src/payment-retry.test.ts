import { describe, it, expect } from "vitest";
import { laundryChargeIdempotencyKey } from "./billing.ts";
import {
  DEFAULT_LAUNDRY_PAYMENT,
  laundryRetryDue,
  parseLaundryPaymentConfig,
  paymentNeededNotice,
  planAfterReleasedClaim,
  planLaundryRetry,
  readLaundryChargeGate,
  parseLaundryRetryBody,
  laundry3dsHoldsEnabled,
  cardSaveKeepsPaymentStatus,
  laundryRetryAuthenticationBody,
  bagCountAuthenticationBody,
  openLaundryAuthentication,
  laundry3dsConfirmIdempotencyKey,
  resumeOwnerLaundry3ds,
  readPaymentIntentSnapshot,
  sweepPaymentIntent,
  shouldReconfirmLaundry3ds,
  unpaidChargeBlocksBooking,
} from "./charges.ts";
import { createIntentForClaim, decideClaimedExit, laundryConfirmIdempotencyKey } from "./laundryLedger.ts";

const hour = 60 * 60 * 1000;

const base = {
  orderId: "ord_1",
  bagCount: 3,
  amountCents: 1800,
  promoCode: null as string | null,
  paymentMethodId: "pm_old",
  rush: false,
  storedBagCount: 3,
  paid: false,
  cardUpdated: false,
};

describe("released claim", () => {
  it("does not confirm the PaymentIntent the release just canceled", () => {
    expect(planAfterReleasedClaim({ action: "confirm_existing", paymentIntentId: "pi_canceled" })).toEqual({
      action: "create",
      idempotencyKey: "released-claim",
      cancelPaymentIntentId: null,
    });
    expect(planAfterReleasedClaim({ action: "needs_authentication", paymentIntentId: "pi_3ds" }).action).toBe("create");
  });
});

describe("stuck payment sweep", () => {
  it("resolves a stuck intent and keeps a live 3DS hold", () => {
    expect(sweepPaymentIntent({ status: "succeeded", attempted: true })).toBe("succeeded");
    expect(sweepPaymentIntent({ status: "canceled", attempted: true })).toBe("canceled");
    expect(sweepPaymentIntent({ status: "requires_action", attempted: true, holdsEnabled: true })).toBe("authentication_required");
    expect(sweepPaymentIntent({
      status: "requires_payment_method",
      attempted: true,
      errorCode: "authentication_required",
      holdsEnabled: true,
    })).toBe("authentication_required");
    expect(sweepPaymentIntent({
      status: "requires_action",
      attempted: true,
      authenticationHoldExpired: true,
      holdsEnabled: true,
    })).toBe("expire_authentication");
    expect(sweepPaymentIntent({ status: "requires_action", attempted: true })).toBe("payment_needed");
    expect(sweepPaymentIntent({
      status: "requires_payment_method",
      attempted: true,
      errorCode: "authentication_required",
    })).toBe("failed");
    expect(sweepPaymentIntent({ status: "requires_payment_method", attempted: false })).toBe("payment_needed");
    expect(sweepPaymentIntent({ status: "requires_payment_method", attempted: true })).toBe("failed");
    expect(sweepPaymentIntent({ status: "processing", attempted: true })).toBe("skip");
  });

  it("keeps sweepStuck when the cron body is parsed", () => {
    expect(parseLaundryRetryBody({ sweepStuck: true })).toEqual({
      orderId: undefined,
      cardUpdated: false,
      runDue: false,
      sweepStuck: true,
    });
    expect(parseLaundryRetryBody({ orderId: "ord_1", runDue: true }).sweepStuck).toBe(false);
  });
});

describe("laundry retry", () => {
  it("confirms the open charge after a decline, then does not charge again once it succeeds", () => {
    const declined = planLaundryRetry({
      ...base,
      existing: { id: "pi_1", status: "requires_payment_method", amount: 1800 },
    });
    expect(declined).toEqual({ action: "confirm_existing", paymentIntentId: "pi_1" });

    const paid = planLaundryRetry({
      ...base,
      paid: true,
      existing: { id: "pi_1", status: "succeeded", amount: 1800 },
    });
    expect(paid.action).toBe("already_charged");
    if (paid.action === "already_charged") expect(paid.paymentIntentId).toBe("pi_1");
  });

  it("keeps one PaymentIntent when the card changes, and a paid order is not charged again", () => {
    const oldKey = laundryChargeIdempotencyKey({
      orderId: "ord_1",
      bagCount: 3,
      rush: false,
      promoCode: null,
      paymentMethodId: "pm_old",
    });
    const newKey = laundryChargeIdempotencyKey({
      orderId: "ord_1",
      bagCount: 4,
      rush: true,
      promoCode: "welcome15",
      paymentMethodId: "pm_new",
    });
    expect(newKey).toBe(oldKey);
    expect(newKey).toBe("laundry-ord_1");

    const updated = planLaundryRetry({
      ...base,
      paymentMethodId: "pm_new",
      cardUpdated: true,
      existing: { id: "pi_1", status: "requires_payment_method", amount: 1800 },
    });
    expect(updated).toEqual({ action: "confirm_existing", paymentIntentId: "pi_1" });

    const paid = planLaundryRetry({
      ...base,
      paid: true,
      paymentMethodId: "pm_new",
      cardUpdated: true,
      existing: { id: "pi_2", status: "succeeded", amount: 1800 },
    });
    expect(paid.action).toBe("already_charged");

    const blocked = readLaundryChargeGate({
      allowed: false,
      reason: "already_paid",
      payment_intent_id: "pi_1",
    });
    expect(blocked).toEqual({
      allowed: false,
      reason: "already_paid",
      token: null,
      cancelIntentId: null,
      paymentIntentId: "pi_1",
    });
  });

  it("sends bank verification back to the customer instead of charging off-session again", () => {
    const plan = planLaundryRetry({
      ...base,
      holdsEnabled: true,
      existing: { id: "pi_3ds", status: "requires_action", amount: 1800 },
    });
    expect(plan).toEqual({ action: "needs_authentication", paymentIntentId: "pi_3ds" });
  });

  it("keeps the same PaymentIntent when a 3DS hold is tapped twice, including after a card update", async () => {
    expect(laundry3dsHoldsEnabled(undefined)).toBe(false);
    expect(laundry3dsHoldsEnabled("")).toBe(false);
    expect(laundry3dsHoldsEnabled("false")).toBe(false);
    expect(laundry3dsHoldsEnabled("true")).toBe(true);
    expect(laundry3dsHoldsEnabled("on")).toBe(false);

    const existing = {
      id: "pi_3ds",
      status: "requires_action",
      amount: 1800,
      errorCode: "authentication_required",
      clientSecret: "pi_3ds_secret_test",
    };
    const first = planLaundryRetry({ ...base, holdsEnabled: true, cardUpdated: false, existing });
    const second = planLaundryRetry({ ...base, holdsEnabled: true, cardUpdated: true, existing });
    expect(first).toEqual({ action: "needs_authentication", paymentIntentId: "pi_3ds" });
    expect(second).toEqual(first);
    expect(openLaundryAuthentication({
      holdsEnabled: true,
      status: "requires_payment_method",
      errorCode: "authentication_required",
    })).toBe(true);
    expect(openLaundryAuthentication({
      holdsEnabled: true,
      status: "requires_action",
      holdExpired: true,
    })).toBe(false);

    const off = planLaundryRetry({ ...base, existing });
    expect(off).toEqual({ action: "confirm_existing", paymentIntentId: "pi_3ds" });
    expect(decideClaimedExit({
      intentId: "pi_3ds",
      intentStatus: "requires_action",
      errorCode: "authentication_required",
    })).toMatchObject({ status: "failed", cancelIntent: true });
    expect(decideClaimedExit({
      intentId: "pi_3ds",
      intentStatus: "requires_payment_method",
      errorCode: "authentication_required",
      holdsEnabled: true,
    }).cancelIntent).toBe(false);

    const keys: string[] = [];
    const claim = { action: "claimed" as const, paymentId: "pay_1" };
    await createIntentForClaim({
      claim,
      orderId: "ord_1",
      create: async (idempotencyKey) => {
        keys.push(idempotencyKey);
        return { id: "pi_3ds" };
      },
    });
    await createIntentForClaim({
      claim,
      orderId: "ord_1",
      create: async (idempotencyKey) => {
        keys.push(idempotencyKey);
        return { id: "pi_3ds" };
      },
    });
    expect(keys).toEqual(["laundry-ord_1-pay_1", "laundry-ord_1-pay_1"]);
    expect(laundryConfirmIdempotencyKey({ orderId: "ord_1", paymentId: "pay_1" })).toBe("laundry-confirm-ord_1-pay_1");
    expect(cardSaveKeepsPaymentStatus("authentication_required")).toBe(true);
    expect(cardSaveKeepsPaymentStatus("payment_needed")).toBe(true);
    expect(cardSaveKeepsPaymentStatus("method_saved")).toBe(false);
    expect(cardSaveKeepsPaymentStatus("paid")).toBe(true);
    expect(cardSaveKeepsPaymentStatus("refunded")).toBe(true);
    const owner = laundryRetryAuthenticationBody({
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      clientSecret: "pi_3ds_secret_test",
    });
    expect(owner?.code).toBe("authentication_required");
    expect(owner?.clientSecret).toBe("pi_3ds_secret_test");
    const stranger = laundryRetryAuthenticationBody({
      ownsOrder: false,
      paymentIntentId: "pi_3ds",
      clientSecret: "pi_3ds_secret_test",
    });
    expect(stranger?.code).toBe("authentication_required");
    expect(stranger).not.toHaveProperty("clientSecret");
    expect(laundryRetryAuthenticationBody({
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      clientSecret: "",
    })).toBeNull();
    const wash = bagCountAuthenticationBody({ paymentIntentId: "pi_3ds", countSaved: true, bagCount: 2 });
    expect(wash.code).toBe("authentication_required");
    expect(wash).not.toHaveProperty("clientSecret");

    expect(readPaymentIntentSnapshot({
      id: "pi_3ds",
      status: "requires_action",
      amount: 1800,
      client_secret: "pi_3ds_secret_test",
      last_payment_error: { code: "authentication_required" },
    })).toEqual({
      id: "pi_3ds",
      status: "requires_action",
      amount: 1800,
      clientSecret: "pi_3ds_secret_test",
      lastErrorCode: "authentication_required",
    });
  });
});

describe("laundry payment config", () => {
  it("defaults the retry slots and the booking block", () => {
    expect(parseLaundryPaymentConfig(null)).toEqual(DEFAULT_LAUNDRY_PAYMENT);
    expect(DEFAULT_LAUNDRY_PAYMENT.retryAfterHours).toEqual([1, 24, 72]);
    expect(DEFAULT_LAUNDRY_PAYMENT.blockBookingWhenUnpaid).toBe(true);
    const parsed = parseLaundryPaymentConfig({ retry_after_hours: [2, 48], block_booking_when_unpaid: false });
    expect(parsed).toEqual({ retryAfterHours: [2, 48], blockBookingWhenUnpaid: false });
  });

  it("blocks another booking only when the flag is on and a counted charge is unpaid", () => {
    expect(unpaidChargeBlocksBooking(DEFAULT_LAUNDRY_PAYMENT, true)).toBe(true);
    expect(unpaidChargeBlocksBooking(DEFAULT_LAUNDRY_PAYMENT, false)).toBe(false);
    expect(unpaidChargeBlocksBooking({ ...DEFAULT_LAUNDRY_PAYMENT, blockBookingWhenUnpaid: false }, true)).toBe(false);
  });

  it("is due at 1h, 24h, and 72h from the first failure and then stops", () => {
    const schedule = [1, 24, 72];
    expect(laundryRetryDue({ failedAtMs: 0, nowMs: hour - 1, attemptsUsed: 0, retryAfterHours: schedule })).toBe(false);
    expect(laundryRetryDue({ failedAtMs: 0, nowMs: hour, attemptsUsed: 0, retryAfterHours: schedule })).toBe(true);
    expect(laundryRetryDue({ failedAtMs: 0, nowMs: 24 * hour, attemptsUsed: 1, retryAfterHours: schedule })).toBe(true);
    expect(laundryRetryDue({ failedAtMs: 0, nowMs: 72 * hour, attemptsUsed: 2, retryAfterHours: schedule })).toBe(true);
    expect(laundryRetryDue({ failedAtMs: 0, nowMs: 1000 * hour, attemptsUsed: 3, retryAfterHours: schedule })).toBe(false);
  });

  it("points the payment notice at the order", () => {
    expect(paymentNeededNotice({ orderId: "ord_9", amountCents: 1800, brand: "visa", last4: "4242" })).toEqual({
      title: "Payment needed",
      body: "We couldn't charge Visa ••4242 for $18.00. Update your card.",
      url: "/orders/ord_9",
    });
  });
});

describe("on-session 3DS confirm", () => {
  const nonce = "11111111-1111-4111-8111-111111111111";
  const key = laundry3dsConfirmIdempotencyKey("pi_3ds", nonce);

  function declined(): FreshIntent {
    return {
      status: "requires_payment_method",
      errorCode: "authentication_required",
      clientSecret: "stale",
      nextAction: null,
    };
  }

  it("confirms requires_payment_method and returns the new requires_action secret", async () => {
    const result = await resumeOwnerLaundry3ds({
      holdsEnabled: true,
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      paymentMethodId: "pm_saved",
      retrieve: async () => declined(),
      claim: async () => nonce,
      confirm: async (args) => {
        expect(args.idempotencyKey).toBe(key);
        expect(args.paymentIntentId).toBe("pi_3ds");
        return { status: "requires_action", errorCode: "authentication_required", clientSecret: "pi_3ds_secret", nextAction: "use_stripe_sdk" };
      },
    });
    expect(result).toEqual({
      action: "authentication_required",
      paymentIntentId: "pi_3ds",
      clientSecret: "pi_3ds_secret",
      idempotencyKey: key,
    });
  });

  it("returns a live requires_action secret without confirming", async () => {
    const result = await resumeOwnerLaundry3ds({
      holdsEnabled: true,
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      paymentMethodId: "pm_saved",
      retrieve: async () => ({
        status: "requires_action",
        errorCode: "authentication_required",
        clientSecret: "pi_3ds_secret",
        nextAction: "use_stripe_sdk",
      }),
      claim: async () => {
        throw new Error("a live requires_action intent is not claimed");
      },
      confirm: async () => {
        throw new Error("a live requires_action intent is not confirmed");
      },
    });
    expect(result).toEqual({
      action: "authentication_required",
      paymentIntentId: "pi_3ds",
      clientSecret: "pi_3ds_secret",
      idempotencyKey: null,
    });
  });

  it("finishes succeeded and processing without confirming", async () => {
    const succeeded = await resumeOwnerLaundry3ds({
      holdsEnabled: true,
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      paymentMethodId: "pm_saved",
      retrieve: async () => ({ status: "succeeded", errorCode: null, clientSecret: null, nextAction: null }),
      claim: async () => nonce,
      confirm: async () => {
        throw new Error("succeeded is not confirmed");
      },
    });
    expect(succeeded).toEqual({ action: "finish", paymentIntentId: "pi_3ds", status: "succeeded" });
    const processing = await resumeOwnerLaundry3ds({
      holdsEnabled: true,
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      paymentMethodId: "pm_saved",
      retrieve: async () => ({ status: "processing", errorCode: null, clientSecret: null, nextAction: null }),
      claim: async () => nonce,
      confirm: async () => {
        throw new Error("processing is not confirmed");
      },
    });
    expect(processing).toEqual({ action: "finish", paymentIntentId: "pi_3ds", status: "processing" });
  });

  it("uses a new key after the customer abandons and the lease is claimed again", async () => {
    let current = declined();
    const keys: string[] = [];
    const confirm = async (args: { paymentIntentId: string; idempotencyKey: string }) => {
      keys.push(args.idempotencyKey);
      current = {
        status: "requires_action",
        errorCode: "authentication_required",
        clientSecret: `secret-${keys.length}`,
        nextAction: "use_stripe_sdk",
      };
      return current;
    };
    const first = await resumeOwnerLaundry3ds({
      holdsEnabled: true,
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      paymentMethodId: "pm_saved",
      retrieve: async () => current,
      claim: async () => "nonce-1",
      confirm,
    });
    current = declined();
    const second = await resumeOwnerLaundry3ds({
      holdsEnabled: true,
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      paymentMethodId: "pm_saved",
      retrieve: async () => current,
      claim: async () => "nonce-2",
      confirm,
    });
    expect(first.action).toBe("authentication_required");
    expect(second.action).toBe("authentication_required");
    expect(keys).toEqual([
      laundry3dsConfirmIdempotencyKey("pi_3ds", "nonce-1"),
      laundry3dsConfirmIdempotencyKey("pi_3ds", "nonce-2"),
    ]);
    expect(keys[0]).not.toBe(keys[1]);
    if (second.action === "authentication_required") expect(second.clientSecret).toBe("secret-2");
  });

  it("reuses the key when the same claim confirms twice", async () => {
    const keys: string[] = [];
    const ids = new Set<string>();
    const input = {
      holdsEnabled: true,
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      paymentMethodId: "pm_saved",
      retrieve: async () => declined(),
      claim: async () => nonce,
      confirm: async (args: { paymentIntentId: string; idempotencyKey: string }) => {
        keys.push(args.idempotencyKey);
        ids.add(args.paymentIntentId);
        return { status: "requires_action", errorCode: "authentication_required", clientSecret: "pi_3ds_secret", nextAction: "use_stripe_sdk" };
      },
    };
    await resumeOwnerLaundry3ds(input);
    await resumeOwnerLaundry3ds(input);
    expect(keys).toEqual([key, key]);
    expect(ids).toEqual(new Set(["pi_3ds"]));
  });

  it("two concurrent owner retries confirm at most once", async () => {
    let taken = false;
    let confirms = 0;
    const run = async () => resumeOwnerLaundry3ds({
      holdsEnabled: true,
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      paymentMethodId: "pm_saved",
      retrieve: async () => declined(),
      claim: async () => (taken ? null : ((taken = true), nonce)),
      confirm: async () => {
        confirms += 1;
        return { status: "requires_action", errorCode: "authentication_required", clientSecret: "pi_3ds_secret", nextAction: "use_stripe_sdk" };
      },
    });
    const [first, second] = await Promise.all([run(), run()]);
    expect(confirms).toBe(1);
    expect([first.action, second.action].sort()).toEqual(["authentication_required", "in_progress"]);
    expect(first.paymentIntentId).toBe("pi_3ds");
    expect(second.paymentIntentId).toBe("pi_3ds");
  });

  it("a failed 3DS challenge is a retryable decline, not a hold", async () => {
    let confirms = 0;
    const ids = new Set<string>();
    let current: FreshIntent = declined();
    const confirm = async (args: { paymentIntentId: string; idempotencyKey: string }) => {
      confirms += 1;
      ids.add(args.paymentIntentId);
      current = {
        status: "requires_payment_method",
        errorCode: "payment_intent_authentication_failure",
        clientSecret: null,
        nextAction: null,
      };
      return current;
    };
    const first = await resumeOwnerLaundry3ds({
      holdsEnabled: true,
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      paymentMethodId: "pm_saved",
      retrieve: async () => current,
      claim: async () => nonce,
      confirm,
    });
    const second = await resumeOwnerLaundry3ds({
      holdsEnabled: true,
      ownsOrder: true,
      paymentIntentId: "pi_3ds",
      paymentMethodId: "pm_saved",
      retrieve: async () => current,
      claim: async () => {
        throw new Error("a failed challenge is not claimed again");
      },
      confirm,
    });
    expect(first).toEqual({
      action: "authentication_failed",
      paymentIntentId: "pi_3ds",
      errorCode: "payment_intent_authentication_failure",
    });
    expect(second).toEqual(first);
    expect(confirms).toBe(1);
    expect(ids).toEqual(new Set(["pi_3ds"]));
    expect(openLaundryAuthentication({
      holdsEnabled: true,
      status: "requires_payment_method",
      errorCode: "payment_intent_authentication_failure",
    })).toBe(false);
    expect(shouldReconfirmLaundry3ds({
      holdsEnabled: true,
      ownsOrder: true,
      status: "requires_payment_method",
      errorCode: "payment_intent_authentication_failure",
    })).toBe(false);
    expect(sweepPaymentIntent({
      status: "requires_payment_method",
      attempted: true,
      errorCode: "payment_intent_authentication_failure",
      holdsEnabled: true,
    })).toBe("failed");
    expect(decideClaimedExit({
      intentId: "pi_3ds",
      intentStatus: "requires_payment_method",
      errorCode: "payment_intent_authentication_failure",
      holdsEnabled: true,
    })).toEqual({
      status: "failed",
      cancelIntent: true,
      reportError: true,
      reason: "payment_intent_authentication_failure",
    });
  });
});

interface FreshIntent {
  status: string;
  errorCode: string | null;
  clientSecret: string | null;
  nextAction: string | null;
}
