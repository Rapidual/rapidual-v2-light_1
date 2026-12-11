import { describe, expect, it } from "vitest";
import { CART_PAYMENT_FAILED, CART_PAYMENT_UNKNOWN, startCartPayment } from "./cartCharge";

type Order = { status: string; reason: string | null };

function harness(initial: string) {
  const order: Order = { status: initial, reason: null };
  const reports: { code: string; reason: string }[] = [];
  let creates = 0;
  const byKey = new Map<string, { id: string; clientSecret: string }>();
  return {
    order,
    reports,
    creates: () => creates,
    keys: () => [...byKey.keys()],
    async pay(opts: {
      customer?: "ok" | "throw";
      intent?: "ok" | "card" | "timeout" | "missing";
      cancelError?: string | null;
    }) {
      return startCartPayment({
        orderId: "order-1",
        amountCents: 1800,
        ensureCustomer: async () => {
          if (opts.customer === "throw") throw new Error("stripe raw customer boom req_secret");
          return "cus_1";
        },
        createPaymentIntent: async ({ idempotencyKey }) => {
          const prev = byKey.get(idempotencyKey);
          if (prev) return prev;
          creates += 1;
          const intent = { id: "pi_1", clientSecret: "sec_1" };
          byKey.set(idempotencyKey, intent);
          if (opts.intent === "timeout") throw { type: "api_error", statusCode: 503, message: "timeout req_secret" };
          if (opts.intent === "card") throw { type: "card_error", statusCode: 402, message: "Your card was declined. req_secret" };
          if (opts.intent === "missing") return { id: "", clientSecret: null };
          return intent;
        },
        readStatus: async () => order.status,
        cancelIfPending: async (reason) => {
          if (opts.cancelError) return { updated: false, error: opts.cancelError };
          order.status = "canceled";
          order.reason = reason;
          return { updated: true, error: null };
        },
        report: (event) => reports.push(event),
      });
    },
  };
}

describe("startCartPayment", () => {
  it("customer create throws: the order is canceled and no PaymentIntent is created", async () => {
    const h = harness("pending_payment");
    const result = await h.pay({ customer: "throw" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result).toMatchObject(CART_PAYMENT_FAILED);
    expect(result.message).not.toContain("req_secret");
    expect(result.message).not.toContain("stripe raw");
    expect(h.order.status).toBe("canceled");
    expect(h.order.reason).toBe("customer_create_failed");
    expect(h.creates()).toBe(0);
  });

  it("a card decline cancels the pending order", async () => {
    const h = harness("pending_payment");
    const result = await h.pay({ intent: "card" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("cart_payment_failed");
    expect(result.message).not.toContain("declined");
    expect(h.order.status).toBe("canceled");
    expect(h.order.reason).toBe("payment_intent_rejected");
  });

  it("a timeout leaves the order pending and a retry with the same key does not create a second PaymentIntent", async () => {
    const h = harness("pending_payment");
    const first = await h.pay({ intent: "timeout" });
    expect(first.ok).toBe(false);
    if (first.ok) return;
    expect(first).toMatchObject(CART_PAYMENT_UNKNOWN);
    expect(first.idempotencyKey).toBe("cart-pi:order-1");
    expect(first.voided).toBe(false);
    expect(h.order.status).toBe("pending_payment");
    expect(h.creates()).toBe(1);

    const second = await h.pay({ intent: "ok" });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.paymentIntentId).toBe("pi_1");
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    expect(h.creates()).toBe(1);
    expect(h.order.status).toBe("pending_payment");
  });

  it("a webhook that already marked the order paid is not overwritten by the void", async () => {
    const h = harness("paid");
    const result = await h.pay({ customer: "throw" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.voided).toBe(false);
    expect(h.order.status).toBe("paid");
    expect(h.creates()).toBe(0);
  });

  it("a failed void is reported and the payment error is still returned", async () => {
    const h = harness("pending_payment");
    const result = await h.pay({ customer: "throw", cancelError: "db down" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toBe(CART_PAYMENT_FAILED.message);
    expect(h.order.status).toBe("pending_payment");
    expect(h.reports).toEqual([{ code: "cart_void_failed", reason: "db down" }]);
  });
});
