import { describe, expect, it } from "vitest";
import type { PricedCartLine } from "./billing";
import {
  cartCheckoutFingerprint,
  cartStripeIdempotencyKey,
  checkoutAttemptRequired,
  decideCheckoutAttempt,
  legacyCheckoutKey,
  parseCheckoutAttemptId,
  runCartCheckout,
  type CartCheckoutIo,
  type CartPaymentIntent,
  type CheckoutOrder,
} from "./cartCheckout";

const ATTEMPT = "11111111-1111-4111-8111-111111111111";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LINE: PricedCartLine = {
  productId: "wm1",
  retailerId: "walmart",
  name: "Milk",
  qty: 2,
  unitPriceCents: 348,
};

function memoryIo() {
  const orders = new Map<string, CheckoutOrder & { fingerprint: string; userId: string }>();
  const byKey = new Map<string, CartPaymentIntent>();
  let creates = 0;
  let seq = 0;
  const errors: { message: string; context: Record<string, string> }[] = [];
  let linkFailures = 0;
  const io: CartCheckoutIo = {
    async claim(input) {
      const key = `${input.userId}:${input.attemptId}`;
      const existing = orders.get(key);
      if (existing) {
        if (existing.fingerprint !== input.fingerprint || existing.subtotalCents !== input.subtotalCents) {
          return { outcome: "conflict" };
        }
        return { outcome: "existing", order: existing };
      }
      const order = {
        id: `ord_${++seq}`,
        status: "pending_payment",
        subtotalCents: input.subtotalCents,
        paymentIntentId: null,
        piAttempt: 1,
        fingerprint: input.fingerprint,
        userId: input.userId,
      };
      orders.set(key, order);
      return { outcome: "created", order };
    },
    async createPaymentIntent(input) {
      const hit = byKey.get(input.idempotencyKey);
      if (hit) return hit;
      creates += 1;
      const pi: CartPaymentIntent = {
        id: `pi_${creates}`,
        clientSecret: `pi_${creates}_secret_test`,
        status: "requires_payment_method",
        amount: input.amount,
      };
      byKey.set(input.idempotencyKey, pi);
      return pi;
    },
    async retrievePaymentIntent(id) {
      for (const pi of byKey.values()) if (pi.id === id) return pi;
      throw new Error("missing");
    },
    async linkPaymentIntent(orderId, paymentIntentId) {
      if (linkFailures > 0) {
        linkFailures -= 1;
        return { error: "link failed" };
      }
      for (const order of orders.values()) {
        if (order.id === orderId) order.paymentIntentId = paymentIntentId;
      }
      return { error: null };
    },
    async readCheckout(orderId) {
      for (const order of orders.values()) if (order.id === orderId) return order;
      return null;
    },
    async noteCanceledPaymentIntent(orderId) {
      for (const order of orders.values()) {
        if (order.id === orderId) {
          order.paymentIntentId = null;
          order.piAttempt += 1;
          return order.piAttempt;
        }
      }
      return 1;
    },
    async cancelPaymentIntent(id) {
      for (const pi of byKey.values()) {
        if (pi.id === id) {
          pi.status = "canceled";
          pi.clientSecret = null;
          return { status: "canceled" };
        }
      }
      return { status: "canceled" };
    },
    async recordError(message, context) {
      errors.push({ message, context });
    },
  };
  return {
    io,
    orders,
    errors,
    creates: () => creates,
    failLinkOnce() {
      linkFailures = 1;
    },
  };
}

const base = {
  userId: USER,
  attemptId: ATTEMPT,
  customerId: "cus_1",
  routeId: null,
  subtotalCents: 696,
  items: [LINE],
};

describe("parseCheckoutAttemptId", () => {
  it("requires a UUID and keeps the same id for a retry", () => {
    expect(parseCheckoutAttemptId(undefined, null).ok).toBe(false);
    expect(parseCheckoutAttemptId("not-a-uuid", null)).toEqual({ ok: false, code: "idempotency_key_invalid" });
    expect(parseCheckoutAttemptId(ATTEMPT, null)).toEqual({ ok: true, id: ATTEMPT });
    expect(parseCheckoutAttemptId(undefined, ATTEMPT.toUpperCase())).toEqual({ ok: true, id: ATTEMPT });
    expect(parseCheckoutAttemptId(ATTEMPT, "22222222-2222-4222-8222-222222222222")).toEqual({
      ok: false,
      code: "idempotency_key_mismatch",
    });
  });

  it("builds one Stripe key per user and attempt, and a new suffix only after a cancel", () => {
    expect(cartStripeIdempotencyKey(USER, ATTEMPT, 1)).toBe(`cart-${USER}-${ATTEMPT}`);
    expect(cartStripeIdempotencyKey(USER, ATTEMPT, 2)).toBe(`cart-${USER}-${ATTEMPT}-2`);
    expect(cartStripeIdempotencyKey("other", ATTEMPT, 1)).not.toBe(cartStripeIdempotencyKey(USER, ATTEMPT, 1));
    expect(cartCheckoutFingerprint([LINE])).toBe("wm1:2:348");
  });
});

describe("legacy checkout key", () => {
  it("turns the flag on only when it is set", () => {
    expect(checkoutAttemptRequired(undefined)).toBe(false);
    expect(checkoutAttemptRequired("")).toBe(false);
    expect(checkoutAttemptRequired("0")).toBe(false);
    expect(checkoutAttemptRequired("1")).toBe(true);
    expect(checkoutAttemptRequired("true")).toBe(true);
  });

  it("rejects a missing id only when enforcement is on", () => {
    const missing = parseCheckoutAttemptId(undefined, null);
    expect(decideCheckoutAttempt(missing, false)).toEqual({ ok: true, mode: "legacy" });
    expect(decideCheckoutAttempt(missing, true)).toMatchObject({
      ok: false,
      code: "idempotency_key_required",
    });
    expect(decideCheckoutAttempt(parseCheckoutAttemptId(ATTEMPT, null), false)).toEqual({
      ok: true,
      mode: "client",
      id: ATTEMPT,
    });
  });

  it("derives one key from the user, the cart, and the version", async () => {
    const first = await legacyCheckoutKey(USER, [LINE], "0", null);
    const again = await legacyCheckoutKey(USER, [LINE], "0", null);
    const nextPurchase = await legacyCheckoutKey(USER, [LINE], "ord_paid", null);
    expect(first).toBe(again);
    expect(first.startsWith("legacy:")).toBe(true);
    expect(nextPurchase).not.toBe(first);
    expect(cartStripeIdempotencyKey(USER, first, 1)).toBe(first);
  });

  it("charges a legacy double submit once and a client retry once", async () => {
    const mem = memoryIo();
    const legacyId = await legacyCheckoutKey(USER, [LINE], "0", null);
    const legacyInput = { ...base, attemptId: legacyId };
    const first = await runCartCheckout(legacyInput, mem.io);
    const second = await runCartCheckout(legacyInput, mem.io);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.retailOrderId).toBe(first.retailOrderId);
    expect(second.paymentIntentId).toBe(first.paymentIntentId);
    expect(mem.creates()).toBe(1);

    const client = await runCartCheckout(base, mem.io);
    const clientRetry = await runCartCheckout(base, mem.io);
    expect(client.ok && clientRetry.ok).toBe(true);
    if (!client.ok || !clientRetry.ok) return;
    expect(clientRetry.paymentIntentId).toBe(client.paymentIntentId);
    expect(mem.creates()).toBe(2);
    expect(mem.orders.size).toBe(2);
  });
});

describe("runCartCheckout", () => {
  it("returns the same order and PaymentIntent for a retry and for eight concurrent taps", async () => {
    const mem = memoryIo();
    const calls = await Promise.all(Array.from({ length: 8 }, () => runCartCheckout(base, mem.io)));
    expect(calls.every((call) => call.ok && call.retailOrderId === "ord_1")).toBe(true);
    expect(new Set(calls.map((call) => (call.ok ? call.paymentIntentId : ""))).size).toBe(1);
    expect(mem.orders.size).toBe(1);
    expect(mem.creates()).toBe(1);
    const retry = await runCartCheckout(base, mem.io);
    expect(retry.ok && retry.retailOrderId).toBe("ord_1");
    expect(mem.creates()).toBe(1);
  });

  it("does not return a canceled PaymentIntent secret after a failed link", async () => {
    const mem = memoryIo();
    mem.failLinkOnce();
    const first = await runCartCheckout(base, mem.io);
    expect(first.ok).toBe(false);
    if (first.ok) return;
    expect(first.code).toBe("checkout_restart");
    expect(first.paymentCancelled).toBe(true);
    expect("clientSecret" in first).toBe(false);
    const second = await runCartCheckout(base, mem.io);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.paymentIntentId).toBe("pi_2");
    expect(second.clientSecret).not.toContain("pi_1");
    expect(mem.creates()).toBe(2);
    expect(mem.orders.size).toBe(1);
  });

  it("refuses the same attempt id for a different cart and allows another user", async () => {
    const mem = memoryIo();
    await runCartCheckout(base, mem.io);
    const changed = await runCartCheckout({
      ...base,
      subtotalCents: 348,
      items: [{ ...LINE, qty: 1 }],
    }, mem.io);
    expect(changed).toMatchObject({ ok: false, code: "checkout_conflict" });
    const other = await runCartCheckout({ ...base, userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }, mem.io);
    expect(other.ok).toBe(true);
    expect(mem.orders.size).toBe(2);
    expect(mem.creates()).toBe(2);
  });
});
