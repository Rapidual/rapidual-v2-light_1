import { describe, expect, it } from "vitest";
import { laundryChargeIdempotencyKey } from "./billing.ts";
import {
  createIntentForClaim,
  decideClaimedExit,
  laundryCancelIdempotencyKey,
  laundryConfirmIdempotencyKey,
  resolveInFlightClaim,
  type ClaimResult,
  type LedgerStatus,
} from "./laundryLedger.ts";

const ORDER = "ord_ledger";
const PAYMENT = "pay_ledger";

describe("laundry charge idempotency keys", () => {
  it("ignores bag count, rush, and card so a retry reuses one PaymentIntent", () => {
    const first = laundryChargeIdempotencyKey({
      orderId: ORDER,
      paymentId: PAYMENT,
      bagCount: 3,
      rush: false,
      paymentMethodId: "pm_a",
    });
    const retry = laundryChargeIdempotencyKey({
      orderId: ORDER,
      paymentId: PAYMENT,
      bagCount: 4,
      rush: true,
      paymentMethodId: "pm_b",
    });
    expect(first).toBe(retry);
    expect(first).toBe(`laundry-${ORDER}-${PAYMENT}`);
  });

  it("uses a different key for a new payment row, and stable confirm and cancel keys", () => {
    const first = laundryChargeIdempotencyKey({ orderId: ORDER, paymentId: PAYMENT });
    const next = laundryChargeIdempotencyKey({ orderId: ORDER, paymentId: "pay_other" });
    expect(next).not.toBe(first);
    expect(laundryConfirmIdempotencyKey({ orderId: ORDER, paymentId: PAYMENT })).toBe(
      `laundry-confirm-${ORDER}-${PAYMENT}`,
    );
    expect(laundryCancelIdempotencyKey("pi_123")).toBe("laundry-cancel-pi_123");
  });
});

describe("decideClaimedExit", () => {
  it("cancels a claim that never received an intent", () => {
    expect(decideClaimedExit({ intentId: null, intentStatus: null })).toEqual({
      status: "canceled",
      cancelIntent: false,
      reportError: true,
      reason: "closed_before_intent",
    });
  });

  it("keeps the row processing when create may have succeeded without an id", () => {
    expect(decideClaimedExit({ intentId: null, intentStatus: null, createUncertain: true })).toMatchObject({
      status: "processing",
      cancelIntent: false,
      reportError: true,
      reason: "create_outcome_unknown",
    });
  });

  it("maps each Stripe status onto one ledger state", () => {
    expect(decideClaimedExit({ intentId: "pi_1", intentStatus: "succeeded" }).status).toBe("succeeded");
    expect(decideClaimedExit({ intentId: "pi_1", intentStatus: "processing" })).toMatchObject({
      status: "processing",
      reportError: false,
      cancelIntent: false,
    });
    expect(decideClaimedExit({ intentId: "pi_1", intentStatus: "requires_action", holdsEnabled: true })).toEqual({
      status: "processing",
      cancelIntent: false,
      reportError: true,
      reason: "authentication_required",
    });
    expect(decideClaimedExit({ intentId: "pi_1", intentStatus: "requires_action" })).toMatchObject({
      status: "failed",
      cancelIntent: true,
    });
    expect(decideClaimedExit({ intentId: "pi_1", intentStatus: "canceled" }).status).toBe("canceled");
    expect(decideClaimedExit({ intentId: "pi_1", intentStatus: "requires_payment_method" })).toMatchObject({
      status: "failed",
      cancelIntent: true,
    });
    expect(decideClaimedExit({
      intentId: "pi_1",
      intentStatus: "requires_payment_method",
      errorCode: "authentication_required",
      holdsEnabled: true,
    })).toEqual({
      status: "processing",
      cancelIntent: false,
      reportError: true,
      reason: "authentication_required",
    });
    expect(decideClaimedExit({
      intentId: "pi_1",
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

  it("keeps the same payment key when the PaymentIntent status cannot be read", () => {
    expect(decideClaimedExit({ intentId: "pi_1", intentStatus: null })).toEqual({
      status: "processing",
      cancelIntent: false,
      reportError: true,
      reason: "intent_status_unreadable",
    });
    expect(decideClaimedExit({ intentId: "pi_1", intentStatus: "" })).toMatchObject({
      status: "processing",
      reason: "intent_status_unreadable",
    });
  });
});

describe("one charge under concurrency and retry", () => {
  function stripe() {
    const intents = new Map<string, { id: string }>();
    return {
      intents,
      async create(key: string) {
        const existing = intents.get(key);
        if (existing) return existing;
        const created = { id: `pi_${intents.size + 1}` };
        intents.set(key, created);
        return created;
      },
    };
  }

  it("two callers, one claimed row, one create even when the key is replayed", async () => {
    const api = stripe();
    let live: string | null = null;
    async function claim(paymentId: string): Promise<ClaimResult> {
      if (live) return { action: "in_flight", paymentId: live };
      live = paymentId;
      return { action: "claimed", paymentId };
    }

    const firstClaim = await claim(PAYMENT);
    const secondClaim = await claim("pay_other");
    const first = await createIntentForClaim({ claim: firstClaim, orderId: ORDER, create: api.create });
    const second = await createIntentForClaim({ claim: secondClaim, orderId: ORDER, create: api.create });
    const replay = await createIntentForClaim({
      claim: firstClaim,
      orderId: ORDER,
      create: api.create,
    });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(replay.id).toBe(first.id);
    expect(api.intents.size).toBe(1);
  });

  it("runs overlapping claims through one lock and still creates one intent", async () => {
    const api = stripe();
    let live: string | null = null;
    let chain: Promise<void> = Promise.resolve();
    function locked<T>(fn: () => Promise<T>): Promise<T> {
      const run = chain.then(fn, fn);
      chain = run.then(() => undefined, () => undefined);
      return run;
    }

    async function worker(paymentId: string) {
      return locked(async () => {
        const claim: ClaimResult = live
          ? { action: "in_flight", paymentId: live }
          : { action: "claimed", paymentId };
        if (claim.action === "claimed") live = paymentId;
        return createIntentForClaim({ claim, orderId: ORDER, create: api.create });
      });
    }

    const [a, b] = await Promise.all([worker("pay_a"), worker("pay_b")]);
    const created = [a, b].filter((row) => row.created);
    expect(created).toHaveLength(1);
    expect(api.intents.size).toBe(1);
  });
});

describe("resolveInFlightClaim", () => {
  function harness(status: string | null, cancel: "canceled" | "succeeded" | "processing" | "open" = "canceled") {
    const transitions: Array<{ status: LedgerStatus; reason: string }> = [];
    let cancels = 0;
    const result = resolveInFlightClaim({
      paymentId: "pay_live",
      paymentIntentId: status === undefined ? null : "pi_live",
      loadIntent: async () => (status ? { status } : null),
      cancelIntent: async () => {
        cancels += 1;
        return cancel;
      },
      transition: async (_id, next, reason) => {
        transitions.push({ status: next, reason });
      },
    });
    return { result, transitions, cancels: () => cancels };
  }

  it("does not touch Stripe when the live row has no intent yet", async () => {
    const { result, transitions, cancels } = harness(null);
    await expect(resolveInFlightClaim({
      paymentId: "pay_live",
      paymentIntentId: null,
      loadIntent: async () => ({ status: "processing" }),
      cancelIntent: async () => "canceled",
      transition: async () => {
        throw new Error("should not transition");
      },
    })).resolves.toEqual({ action: "busy" });
    expect(cancels()).toBe(0);
    expect(transitions).toEqual([]);
    expect(await result).toEqual({ action: "busy" });
  });

  it("records success and does not open another charge", async () => {
    const { result, transitions, cancels } = harness("succeeded");
    await expect(result).resolves.toEqual({ action: "already_paid", paymentIntentId: "pi_live" });
    expect(cancels()).toBe(0);
    expect(transitions).toEqual([{ status: "succeeded", reason: "intent_succeeded" }]);
  });

  it("leaves a processing intent alone", async () => {
    const { result, cancels } = harness("processing");
    await expect(result).resolves.toEqual({ action: "pending", paymentIntentId: "pi_live" });
    expect(cancels()).toBe(0);
  });

  it("does not cancel a 3DS hold when a second caller finds the in-flight row", async () => {
    await expect(resolveInFlightClaim({
      paymentId: "pay_live",
      paymentIntentId: "pi_live",
      holdsEnabled: true,
      loadIntent: async () => ({ status: "requires_action" }),
      cancelIntent: async () => {
        throw new Error("should not cancel");
      },
      transition: async () => {
        throw new Error("should not transition");
      },
    })).resolves.toEqual({ action: "needs_authentication", paymentIntentId: "pi_live" });
  });

  it("cancels a dead open intent and releases the row for one new claim", async () => {
    const { result, transitions, cancels } = harness("requires_action");
    await expect(result).resolves.toEqual({ action: "released" });
    expect(cancels()).toBe(1);
    expect(transitions).toEqual([{ status: "canceled", reason: "superseded_open_intent" }]);
  });

  it("does not release the row when cancel sees the intent still processing", async () => {
    const { result, transitions } = harness("requires_confirmation", "processing");
    await expect(result).resolves.toEqual({ action: "pending", paymentIntentId: "pi_live" });
    expect(transitions).toEqual([]);
  });
});
