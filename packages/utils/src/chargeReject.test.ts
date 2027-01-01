import { describe, expect, it } from "vitest";
import {
  acknowledgeChargeReject,
  bagAckEnqueuesCountedPush,
  bagSettleNeedsMismatch,
  chargeRejectArgs,
  chargeRejectWasRecorded,
} from "./chargeReject.ts";
import { deliverStripeEvent, type StripeEventGate } from "./stripeEvents.ts";

describe("chargeRejectArgs", () => {
  it("keeps the event, PaymentIntent, order, reason, and amounts, and drops secrets", () => {
    const args = chargeRejectArgs({
      stripeEventId: "evt_1",
      eventType: "payment_intent.succeeded",
      paymentIntentId: "pi_1",
      orderId: "ord_1",
      orderKind: "bags",
      reason: "PaymentIntent does not match card 4242424242424242 pi_1_secret_abc sk_test_51SECRET",
      expectedAmountCents: 1800,
      chargeAmountCents: 1800,
      amountReceivedCents: 1800,
      currency: "USD",
      stripeCustomerId: "cus_1",
      lease: "lease-1",
    });
    expect(args).toEqual({
      p_event_id: "evt_1",
      p_event_type: "payment_intent.succeeded",
      p_intent_id: "pi_1",
      p_order_id: "ord_1",
      p_kind: "bags",
      p_reason: "PaymentIntent does not match card [redacted] [redacted] [redacted]",
      p_expected_amount_cents: 1800,
      p_amount_cents: 1800,
      p_amount_received_cents: 1800,
      p_currency: "usd",
      p_stripe_customer_id: "cus_1",
      p_lease: "lease-1",
    });
    expect(JSON.stringify(args)).not.toContain("secret");
    expect(JSON.stringify(args)).not.toContain("4242");
    expect(JSON.stringify(args)).toContain("cus_1");
  });

  it("drops non-integer amounts and unknown kinds", () => {
    const args = chargeRejectArgs({
      stripeEventId: "evt_2",
      paymentIntentId: null,
      orderId: null,
      eventType: "payment_intent.succeeded",
      orderKind: "nope",
      stripeCustomerId: null,
      reason: "",
      expectedAmountCents: 1.5,
      chargeAmountCents: Number.NaN,
      amountReceivedCents: null,
      currency: null,
      lease: "lease-2",
    });
    expect(args.p_kind).toBe("unknown");
    expect(args.p_reason).toBe("Charge rejected");
    expect(args.p_expected_amount_cents).toBeNull();
    expect(args.p_amount_cents).toBeNull();
    expect(args.p_amount_received_cents).toBeNull();
  });
});

describe("acknowledgeChargeReject", () => {
  it("retries when the row was not written and acknowledges only after it was", () => {
    expect(acknowledgeChargeReject(false)).toEqual({ ok: false, retry: true });
    expect(acknowledgeChargeReject(true)).toEqual({ ok: false, outcome: "mismatch" });
    expect(chargeRejectWasRecorded({ recorded: true, duplicate: true })).toBe(true);
    expect(chargeRejectWasRecorded({ recorded: false })).toBe(false);
    expect(chargeRejectWasRecorded(null)).toBe(false);
  });
});

interface Row {
  status: "processing" | "processed" | "failed" | "mismatch";
  lease: string;
  updatedAt: number;
}

function memoryGate(): StripeEventGate & { rows: Map<string, Row> } {
  const rows = new Map<string, Row>();
  let chain = Promise.resolve();
  const lock = <T>(fn: () => T): Promise<T> => {
    const run = chain.then(fn);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  let seq = 0;
  return {
    rows,
    claim(id) {
      return lock(() => {
        const row = rows.get(id);
        if (!row) {
          const lease = `lease-${++seq}`;
          rows.set(id, { status: "processing", lease, updatedAt: Date.now() });
          return { outcome: "claimed" as const, lease };
        }
        if (row.status === "processed" || row.status === "mismatch") {
          return { outcome: "duplicate" as const, lease: null };
        }
        if (row.status === "failed") {
          const lease = `lease-${++seq}`;
          rows.set(id, { status: "processing", lease, updatedAt: Date.now() });
          return { outcome: "claimed" as const, lease };
        }
        return { outcome: "inflight" as const, lease: null };
      });
    },
    complete(id, lease, outcome) {
      return lock(() => {
        const row = rows.get(id);
        if (!row || row.lease !== lease || row.status !== "processing") return false;
        row.status = outcome === "mismatch" ? "mismatch" : "processed";
        return true;
      });
    },
    release(id, lease) {
      return lock(() => {
        const row = rows.get(id);
        if (!row || row.lease !== lease || row.status !== "processing") return;
        row.status = "failed";
      });
    },
  };
}

describe("a succeeded-charge reject", () => {
  it("is not marked processed when the reject row was not recorded", async () => {
    const gate = memoryGate();
    const delivery = await deliverStripeEvent(
      "evt_silent",
      "payment_intent.succeeded",
      gate,
      async () => acknowledgeChargeReject(false),
    );
    expect(delivery).toEqual({ httpStatus: 500, applied: false, duplicate: false });
    expect(gate.rows.get("evt_silent")?.status).not.toBe("processed");
  });

  it("is marked mismatch, not processed, after the row is recorded, and a replay does not record again", async () => {
    const gate = memoryGate();
    const recorded: string[] = [];
    const handle = async () => {
      recorded.push("evt_mismatch");
      return acknowledgeChargeReject(true);
    };
    const first = await deliverStripeEvent("evt_mismatch", "payment_intent.succeeded", gate, handle);
    const second = await deliverStripeEvent("evt_mismatch", "payment_intent.succeeded", gate, handle);
    expect(first).toEqual({ httpStatus: 200, applied: false, duplicate: false });
    expect(second).toEqual({ httpStatus: 200, applied: false, duplicate: true });
    expect(recorded).toEqual(["evt_mismatch"]);
    expect(gate.rows.get("evt_mismatch")?.status).toBe("mismatch");
  });

  it("leaves one record when the same event is delivered concurrently", async () => {
    const gate = memoryGate();
    const recorded: string[] = [];
    const deliveries = await Promise.all(
      Array.from({ length: 8 }, () =>
        deliverStripeEvent("evt_race", "payment_intent.succeeded", gate, async () => {
          recorded.push("evt_race");
          return acknowledgeChargeReject(true);
        }),
      ),
    );
    expect(recorded).toEqual(["evt_race"]);
    expect(deliveries.filter((delivery) => delivery.duplicate || delivery.httpStatus === 500)).toHaveLength(7);
    expect(gate.rows.get("evt_race")?.status).toBe("mismatch");
  });

  it("enqueues the counted-charge push when a settled bag charge is redelivered", async () => {
    expect(bagAckEnqueuesCountedPush({ kind: "bags", action: "already_settled" })).toBe(true);
    expect(bagAckEnqueuesCountedPush({ kind: "bags", alreadySettled: true })).toBe(true);
    expect(bagAckEnqueuesCountedPush({ kind: "bags", action: "settle" })).toBe(true);
    expect(bagAckEnqueuesCountedPush({ kind: "tip", action: "already_settled" })).toBe(false);
    expect(bagAckEnqueuesCountedPush({ kind: "bags", action: "mismatch" })).toBe(false);
    const gate = memoryGate();
    const enqueued: string[] = [];
    const delivery = await deliverStripeEvent(
      "evt_recount",
      "payment_intent.succeeded",
      gate,
      async () => {
        if (bagAckEnqueuesCountedPush({ kind: "bags", action: "already_settled" })) {
          enqueued.push("laundry:order:counted:pi_recount");
        }
        return { ok: true, outcome: "settled" };
      },
    );
    expect(enqueued).toEqual(["laundry:order:counted:pi_recount"]);
    expect(delivery).toEqual({ httpStatus: 200, applied: true, duplicate: false });
    expect(gate.rows.get("evt_recount")?.status).toBe("processed");
  });

  it("records a missing laundry order as a mismatch instead of asking Stripe to retry", async () => {
    expect(bagSettleNeedsMismatch({ applied: false, reason: "missing" })).toBe(true);
    expect(bagSettleNeedsMismatch({ applied: true, reason: "missing" })).toBe(false);
    const gate = memoryGate();
    const delivery = await deliverStripeEvent(
      "evt_missing_order",
      "payment_intent.succeeded",
      gate,
      async () => {
        const settled = { applied: false, reason: "missing" };
        if (bagSettleNeedsMismatch(settled)) return acknowledgeChargeReject(true);
        return { ok: false, retry: false as const };
      },
    );
    expect(delivery).toEqual({ httpStatus: 200, applied: false, duplicate: false });
    expect(gate.rows.get("evt_missing_order")?.status).toBe("mismatch");
  });

  it("does not acknowledge a bare failure of payment_intent.succeeded", async () => {
    const gate = memoryGate();
    const delivery = await deliverStripeEvent("evt_bare", "payment_intent.succeeded", gate, async () => ({ ok: false }));
    expect(delivery.httpStatus).toBe(500);
    expect(gate.rows.get("evt_bare")?.status).not.toBe("processed");
  });
});
