import { describe, expect, it } from "vitest";
import type { PricedCartLine } from "./billing.ts";
import {
  cartCheckoutFingerprint,
  cartCheckoutHttpBody,
  cartStripeIdempotencyKey,
  runCartCheckout,
  type CartCheckoutIo,
  type CartPaymentIntent,
  type CheckoutOrder,
} from "./cartCheckout.ts";

const ATTEMPT = "11111111-1111-4111-8111-111111111111";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const FILLED_ROUTE = "oc-newport-coast";
const LINE: PricedCartLine = {
  productId: "wm1",
  retailerId: "walmart",
  name: "Milk",
  qty: 2,
  unitPriceCents: 348,
};

/**
 * In-memory claim that matches 0085: the trigger fills route_id, and a retry
 * that omits route_id is the same checkout. Stripe create is idempotent on
 * the checkout-derived key. confirm is counted separately and stays unused
 * because cart checkout returns a client secret for the app to confirm.
 */
function retryIo() {
  const orders = new Map<string, CheckoutOrder & { fingerprint: string; userId: string }>();
  const byKey = new Map<string, CartPaymentIntent>();
  const createKeys: string[] = [];
  const confirmKeys: string[] = [];
  let seq = 0;
  let claimChain = Promise.resolve();

  async function claimLocked(input: Parameters<CartCheckoutIo["claim"]>[0]): ReturnType<CartCheckoutIo["claim"]> {
    const attemptId = input.attemptId;
    if (!attemptId) throw new Error("this test uses a client attempt id");
    const key = `${input.userId}:${attemptId}`;
    const existing = orders.get(key);
    if (existing) {
      if (existing.fingerprint !== input.fingerprint || existing.subtotalCents !== input.subtotalCents) {
        return { outcome: "conflict" };
      }
      if (input.routeId && existing.routeId !== input.routeId) {
        return { outcome: "conflict" };
      }
      return { outcome: "existing", order: existing };
    }
    const order = {
      id: `ord_${++seq}`,
      status: "pending_payment",
      subtotalCents: input.subtotalCents,
      paymentIntentId: null as string | null,
      piAttempt: 1,
      attemptId,
      routeId: input.routeId ?? FILLED_ROUTE,
      fingerprint: input.fingerprint,
      userId: input.userId,
    };
    orders.set(key, order);
    return { outcome: "created", order };
  }

  const io: CartCheckoutIo = {
    claim(input) {
      const run = claimChain.then(() => claimLocked(input));
      claimChain = run.then(() => undefined, () => undefined);
      return run;
    },
    async createPaymentIntent(input) {
      createKeys.push(input.idempotencyKey);
      const hit = byKey.get(input.idempotencyKey);
      if (hit) return { ...hit };
      const created: CartPaymentIntent = {
        id: `pi_${byKey.size + 1}`,
        clientSecret: `pi_${byKey.size + 1}_secret_test`,
        status: "requires_payment_method",
        amount: input.amount,
      };
      byKey.set(input.idempotencyKey, created);
      return { ...created };
    },
    async retrievePaymentIntent(id) {
      for (const intent of byKey.values()) if (intent.id === id) return { ...intent };
      throw new Error("missing PaymentIntent");
    },
    async findPaymentIntent(idempotencyKey) {
      const hit = byKey.get(idempotencyKey);
      return hit ? { ...hit } : null;
    },
    async linkPaymentIntent(orderId, paymentIntentId) {
      for (const order of orders.values()) {
        if (order.id === orderId) order.paymentIntentId = paymentIntentId;
      }
      return { error: null };
    },
    async readCheckout(orderId) {
      for (const order of orders.values()) if (order.id === orderId) return order;
      return null;
    },
    async noteCanceledPaymentIntent() {
      return { recorded: false };
    },
    async cancelPaymentIntent() {
      return { status: "canceled" };
    },
    async recordError(message) {
      throw new Error(`checkout error must not be swallowed: ${message}`);
    },
  };

  return {
    io,
    orders,
    createKeys,
    confirmKeys,
    uniqueCreates() {
      return byKey.size;
    },
    markPaid() {
      for (const order of orders.values()) order.status = "paid";
      for (const intent of byKey.values()) {
        intent.status = "succeeded";
      }
    },
    confirm(idempotencyKey: string) {
      confirmKeys.push(idempotencyKey);
      const hit = byKey.get(idempotencyKey);
      if (!hit) throw new Error("confirm without a PaymentIntent");
      hit.status = "succeeded";
      return hit;
    },
  };
}

const firstCall = {
  userId: USER,
  attemptId: ATTEMPT,
  customerId: "cus_1",
  routeId: null as string | null,
  subtotalCents: 696,
  items: [LINE],
};

describe("cart checkout retry without route_id", () => {
  it("lost-reply paid checkout retry without route_id charges Stripe once", async () => {
    const mem = retryIo();
    const created = await runCartCheckout(firstCall, mem.io);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const key = cartStripeIdempotencyKey(USER, ATTEMPT, 1);
    mem.confirm(key);
    mem.markPaid();

    // The paid reply never reached the 1.0 app. The retry omits route_id.
    const retry = await runCartCheckout({ ...firstCall, routeId: null }, mem.io);
    expect(retry).toMatchObject({
      ok: false,
      status: 409,
      code: "already_paid",
      retailOrderId: created.retailOrderId,
    });
    expect(cartCheckoutHttpBody(retry)).toEqual({
      code: "already_paid",
      retailOrderId: created.retailOrderId,
    });
    const stored = [...mem.orders.values()][0];
    expect(stored?.id).toBe(created.retailOrderId);
    expect(stored?.paymentIntentId).toBe(created.paymentIntentId);
    expect(stored?.status).toBe("paid");
    expect(mem.uniqueCreates()).toBe(1);
    expect(new Set(mem.createKeys).size).toBe(1);
    expect(mem.createKeys.every((item) => item === key)).toBe(true);
    expect(mem.confirmKeys).toEqual([key]);
  });

  it("an unpaid 1.0 retry without route_id returns the same order and PaymentIntent", async () => {
    const mem = retryIo();
    const first = await runCartCheckout(firstCall, mem.io);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const retry = await runCartCheckout({ ...firstCall, routeId: null }, mem.io);
    expect(retry).toEqual(first);
    expect(mem.uniqueCreates()).toBe(1);
    expect(mem.createKeys).toEqual([cartStripeIdempotencyKey(USER, ATTEMPT, 1)]);
  });

  it("two concurrent identical calls produce exactly one charge", async () => {
    const mem = retryIo();
    const [a, b] = await Promise.all([
      runCartCheckout(firstCall, mem.io),
      runCartCheckout(firstCall, mem.io),
    ]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.retailOrderId).toBe(b.retailOrderId);
    expect(a.paymentIntentId).toBe(b.paymentIntentId);
    expect(mem.orders.size).toBe(1);
    expect(mem.uniqueCreates()).toBe(1);
    expect(new Set(mem.createKeys).size).toBe(1);
  });

  it("a different payload under the same key is rejected", async () => {
    const mem = retryIo();
    const first = await runCartCheckout(firstCall, mem.io);
    expect(first.ok).toBe(true);
    const changed = await runCartCheckout({
      ...firstCall,
      subtotalCents: 348,
      items: [{ ...LINE, qty: 1 }],
    }, mem.io);
    expect(changed).toMatchObject({ ok: false, status: 409, code: "checkout_conflict" });
    expect(cartCheckoutHttpBody(changed)).toEqual({ code: "checkout_conflict" });
    expect(mem.uniqueCreates()).toBe(1);
    expect(cartCheckoutFingerprint(firstCall.items)).not.toBe(cartCheckoutFingerprint([{ ...LINE, qty: 1 }]));
  });
});
