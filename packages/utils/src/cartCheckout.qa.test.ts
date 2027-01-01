import { describe, expect, it } from "vitest";
import { runCartCheckout, type CartCheckoutIo, type CartPaymentIntent, type CheckoutOrder } from "./cartCheckout.ts";
import type { PricedCartLine } from "./billing.ts";

const ATTEMPT = "11111111-1111-4111-8111-111111111111";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LINE: PricedCartLine = {
  productId: "wm1",
  retailerId: "walmart",
  name: "Milk",
  qty: 2,
  unitPriceCents: 348,
};

/** Stripe create replays the original body. retrieve returns the live PaymentIntent. */
function staleReplayIo() {
  const orders = new Map<string, CheckoutOrder & { fingerprint: string; userId: string }>();
  const byKey = new Map<string, { current: CartPaymentIntent; snapshot: CartPaymentIntent }>();
  let creates = 0;
  let seq = 0;
  let linkFailures = 0;
  let noteFailures = 0;
  const io: CartCheckoutIo = {
    async claim(input) {
      const attemptId = input.attemptId ?? `drv:${input.userId.slice(0, 8)}`;
      const key = `${input.userId}:${attemptId}`;
      const existing = orders.get(key);
      if (existing) {
        if (existing.fingerprint !== input.fingerprint) return { outcome: "conflict" };
        return { outcome: "existing", order: existing };
      }
      const order = {
        id: `ord_${++seq}`,
        status: "pending_payment",
        subtotalCents: input.subtotalCents,
        paymentIntentId: null,
        piAttempt: 1,
        attemptId,
        routeId: input.routeId,
        fingerprint: input.fingerprint,
        userId: input.userId,
      };
      orders.set(key, order);
      return { outcome: "created" as const, order };
    },
    async createPaymentIntent(input) {
      const hit = byKey.get(input.idempotencyKey);
      if (hit) return { ...hit.snapshot };
      creates += 1;
      const current: CartPaymentIntent = {
        id: `pi_${creates}`,
        clientSecret: `pi_${creates}_secret_test`,
        status: "requires_payment_method",
        amount: input.amount,
      };
      byKey.set(input.idempotencyKey, { current, snapshot: { ...current } });
      return { ...current };
    },
    async retrievePaymentIntent(id) {
      for (const pi of byKey.values()) if (pi.current.id === id) return { ...pi.current };
      throw new Error("missing");
    },
    async findPaymentIntent(idempotencyKey) {
      const hit = byKey.get(idempotencyKey);
      return hit ? { ...hit.current } : null;
    },
    async linkPaymentIntent(orderId, paymentIntentId) {
      if (linkFailures > 0) {
        linkFailures -= 1;
        return { error: "link failed" };
      }
      for (const order of orders.values()) if (order.id === orderId) order.paymentIntentId = paymentIntentId;
      return { error: null };
    },
    async readCheckout(orderId) {
      for (const order of orders.values()) if (order.id === orderId) return order;
      return null;
    },
    async noteCanceledPaymentIntent(orderId, expectedPaymentIntentId, expectedAttempt) {
      if (noteFailures > 0) {
        noteFailures -= 1;
        return { recorded: false };
      }
      for (const order of orders.values()) {
        if (order.id !== orderId) continue;
        if (order.piAttempt >= 3) {
          return {
            recorded: true,
            cleared: false,
            paymentIntentId: order.paymentIntentId,
            piAttempt: order.piAttempt,
            terminal: true,
          };
        }
        const matches = order.paymentIntentId === expectedPaymentIntentId
          || (order.paymentIntentId == null && order.piAttempt === expectedAttempt);
        if (!matches) {
          return { recorded: true, cleared: false, paymentIntentId: order.paymentIntentId, piAttempt: order.piAttempt };
        }
        order.paymentIntentId = null;
        order.piAttempt += 1;
        return { recorded: true, cleared: true, piAttempt: order.piAttempt };
      }
      return { recorded: true, cleared: false, paymentIntentId: null, piAttempt: 0 };
    },
    async cancelPaymentIntent(id) {
      for (const pi of byKey.values()) {
        if (pi.current.id === id) {
          pi.current.status = "canceled";
          pi.current.clientSecret = null;
          return { status: "canceled" };
        }
      }
      return { status: "canceled" };
    },
    async recordError() {},
  };
  return {
    io,
    failBoth() {
      linkFailures = 1;
      noteFailures = 1;
    },
  };
}

const priced = {
  userId: USER,
  customerId: "cus_1",
  routeId: null as string | null,
  subtotalCents: 696,
  items: [LINE],
};

async function retryAfterFailedClear(attemptId: string | null) {
  const mem = staleReplayIo();
  mem.failBoth();
  const input = { ...priced, attemptId };
  const first = await runCartCheckout(input, mem.io);
  expect(first).toMatchObject({ ok: false, status: 500 });
  expect(JSON.stringify(first)).not.toContain("secret");
  const retry = await runCartCheckout(input, mem.io);
  expect(retry.ok).toBe(true);
  if (!retry.ok) return;
  expect(retry.paymentIntentId).not.toBe("pi_1");
  expect(retry.clientSecret).not.toContain("pi_1");
  expect(JSON.stringify(retry)).not.toContain("pi_1_secret");
}

describe("cart checkout QA", () => {
  it("B-220 does not return a canceled secret on the retry after a failed clear", async () => {
    await retryAfterFailedClear(ATTEMPT);
  });

  it("B-220n does not return a canceled secret on a derived-key retry", async () => {
    await retryAfterFailedClear(null);
  });
});
