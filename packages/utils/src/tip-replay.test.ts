import { describe, expect, it } from "vitest";
import { createUsableTipIntent, planTipCharge, tipIdempotencyKey } from "./charges.ts";

const ORDER = "11111111-1111-4111-8111-111111111111";

/** Stripe's rule: one key, one payment, and the first answer is replayed as it was. */
function stripe() {
  const byKey = new Map<string, { id: string; status: string }>();
  const now = new Map<string, string>();
  return {
    made: () => now.size,
    cancel: (id: string) => now.set(id, "canceled"),
    io: {
      create: async (key: string) => {
        const seen = byKey.get(key);
        if (seen) return seen;
        const pi = { id: `pi_${now.size + 1}`, status: "requires_confirmation" };
        byKey.set(key, pi);
        now.set(pi.id, pi.status);
        return pi;
      },
      retrieve: async (id: string) => ({ id, status: now.get(id) ?? "missing" }),
    },
  };
}

describe("tipping again after changing the amount", () => {
  it("$5, then $8, then $5 again gets a payment that can be charged", async () => {
    const s = stripe();
    const five = await createUsableTipIntent(tipIdempotencyKey(ORDER, 500), s.io);
    s.cancel(five!.id);
    const eight = await createUsableTipIntent(tipIdempotencyKey(ORDER, 800), s.io);
    s.cancel(eight!.id);
    const again = await createUsableTipIntent(tipIdempotencyKey(ORDER, 500), s.io);
    expect(again).toMatchObject({ status: "requires_confirmation" });
    expect(again!.id).not.toBe(five!.id);
    // A retry of the same tap finds the same payment, never a second one.
    expect((await createUsableTipIntent(tipIdempotencyKey(ORDER, 500), s.io))!.id).toBe(again!.id);
    expect(s.made()).toBe(3);
  });

  it("keeps the one payment on an ordinary retry, whatever state it reached", async () => {
    const s = stripe();
    const first = await createUsableTipIntent("k", s.io);
    const second = await createUsableTipIntent("k", { ...s.io, retrieve: async (id) => ({ id, status: "succeeded" }) });
    expect(second).toEqual({ id: first!.id, status: "succeeded" });
    expect(s.made()).toBe(1);
  });

  it("gives up without a charge when Stripe can't say what state it is in", async () => {
    const s = stripe();
    expect(await createUsableTipIntent("k", { ...s.io, retrieve: async () => null })).toBeNull();
    expect(await createUsableTipIntent("k", { ...s.io, retrieve: async (id) => ({ id, status: "canceled" }) })).toBeNull();
  });

  it("is the path the plan takes when the amount changes", () => {
    expect(planTipCharge({
      orderId: ORDER, requestedCents: 500, stage: "delivered", paid: true, tipCents: 0, paymentMethodId: "pm_1",
      existing: { id: "pi_8", status: "requires_payment_method", amount: 800, clientSecret: null },
    })).toEqual({ action: "create", idempotencyKey: tipIdempotencyKey(ORDER, 500), cancelPaymentIntentId: "pi_8" });
  });
});
