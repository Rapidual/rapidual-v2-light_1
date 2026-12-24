import { describe, expect, it } from "vitest";
import { runCartCheckout, type CartCheckoutIo, type CartPaymentIntent, type CheckoutOrder } from "./cartCheckout.ts";

// QA (c0fca91): processing / succeeded orphans, stale attempts and the cap, with a fake IO whose
// noteCanceledPaymentIntent follows the SQL in 0014 (cleared on PI match, or null PI at the matching attempt; terminal at 3).
function world(opts: { piAttempt?: number; stored?: string | null; linkFailures?: number; orphan?: Partial<CartPaymentIntent> | null; storedStatus?: string; cancelThrowsOn?: string[] } = {}) {
  const order: CheckoutOrder = { id: "o1", status: "pending_payment", subtotalCents: 696, paymentIntentId: opts.stored ?? null, piAttempt: opts.piAttempt ?? 1, attemptId: "a1", routeId: null };
  const pis = new Map<string, CartPaymentIntent>(); const byKey = new Map<string, string>();
  const calls = { create: 0, cancel: [] as string[], note: 0, link: [] as string[], find: 0 };
  let n = 0; let linkFailures = opts.linkFailures ?? 0;
  if (opts.stored) pis.set(opts.stored, { id: opts.stored, clientSecret: opts.stored + "_secret_x", status: opts.storedStatus ?? "requires_payment_method", amount: 696 });
  const keyOf = () => "cart-u1-a1" + (order.piAttempt > 1 ? "-" + order.piAttempt : "");
  if (opts.orphan) { const o = { id: "pi_orphan", clientSecret: "pi_orphan_secret_x", status: "requires_payment_method", amount: 696, ...opts.orphan } as CartPaymentIntent; pis.set(o.id, o); byKey.set(keyOf(), o.id); }
  const io: CartCheckoutIo = {
    async claim() { return { outcome: "existing", order: { ...order } }; },
    async createPaymentIntent(input) {
      const hit = byKey.get(input.idempotencyKey); if (hit) return { ...pis.get(hit)! };
      calls.create++; n++; const pi = { id: "pi_" + n, clientSecret: "pi_" + n + "_secret_x", status: "requires_payment_method", amount: input.amount };
      pis.set(pi.id, pi); byKey.set(input.idempotencyKey, pi.id); return { ...pi };
    },
    async retrievePaymentIntent(id) { return { ...pis.get(id)! }; },
    async findPaymentIntent(key) { calls.find++; const id = byKey.get(key); return id ? { ...pis.get(id)! } : null; },
    async linkPaymentIntent(_o, id) { calls.link.push(id); if (linkFailures > 0) { linkFailures--; return { error: "link failed" }; } if (order.paymentIntentId && order.paymentIntentId !== id) return { error: "payment was not linked" }; order.paymentIntentId = id; return { error: null }; },
    async readCheckout() { return { ...order }; },
    async noteCanceledPaymentIntent(_o, expected, expectedAttempt) {
      calls.note++;
      if (order.piAttempt >= 3) return { recorded: true, cleared: false, paymentIntentId: order.paymentIntentId, piAttempt: order.piAttempt, terminal: true };
      if (order.paymentIntentId === expected || (order.paymentIntentId === null && order.piAttempt === expectedAttempt)) { order.paymentIntentId = null; order.piAttempt++; return { recorded: true, cleared: true, piAttempt: order.piAttempt }; }
      return { recorded: true, cleared: false, paymentIntentId: order.paymentIntentId, piAttempt: order.piAttempt, terminal: false };
    },
    async cancelPaymentIntent(id) { calls.cancel.push(id); const p = pis.get(id)!; if (p.status === "processing" || p.status === "succeeded" || (opts.cancelThrowsOn ?? []).includes(id)) throw new Error("payment_intent_unexpected_state"); p.status = "canceled"; return { status: "canceled" }; },
    async recordError() {},
  };
  const run = () => runCartCheckout({ userId: "u1", attemptId: "a1", customerId: "cus", routeId: null, subtotalCents: 696, items: [] }, io);
  return { order, pis, calls, run };
}
const livePaid = (pis: Map<string, CartPaymentIntent>) => [...pis.values()].filter((p) => p.status !== "canceled").length;

describe("QA c0fca91 orphans, stale attempts, cap", () => {
  it("Q1 processing orphan: never canceled, no new PI, 500 checkout_restart (retryable)", async () => {
    const w = world({ orphan: { status: "processing" } });
    const r = await w.run();
    expect(r).toMatchObject({ status: 500, code: "checkout_restart" });
    expect(w.calls.cancel).toEqual([]); expect(w.calls.create).toBe(0); expect(w.calls.note).toBe(0);
  });
  it("Q1b once the processing orphan settles to succeeded the retry is 409 already_paid and links it", async () => {
    const w = world({ orphan: { status: "processing" } });
    await w.run(); w.pis.get("pi_orphan")!.status = "succeeded";
    const r = await w.run();
    expect(r).toMatchObject({ status: 409, code: "already_paid" }); expect(w.order.paymentIntentId).toBe("pi_orphan"); expect(w.calls.create).toBe(0);
  });
  it("Q2 linked PI that is processing: resume never cancels it", async () => {
    const w = world({ stored: "pi_s", storedStatus: "processing" });
    const r = await w.run();
    expect(w.calls.cancel).toEqual([]); expect(w.calls.create).toBe(0);
    expect([200, 500]).toContain(r.status);
  });
  it("Q3 succeeded orphan: 409 already_paid, linked, no second PI", async () => {
    const w = world({ orphan: { status: "succeeded" } });
    const r = await w.run();
    expect(r).toMatchObject({ status: 409, code: "already_paid" }); expect(w.calls.create).toBe(0); expect(w.order.paymentIntentId).toBe("pi_orphan");
  });
  it("Q4 payable orphan at attempt 2 whose link fails: canceled, then the roll clears null at attempt 2 (P32-8)", async () => {
    const w = world({ piAttempt: 2, orphan: {}, linkFailures: 1 });
    const r = await w.run();
    expect(w.calls.cancel).toContain("pi_orphan"); expect(w.order.piAttempt).toBe(3);
    expect(r).toMatchObject({ status: 200 }); expect(livePaid(w.pis)).toBe(1);
  });
  it("Q5 cap: at attempt 3 a link failure gives terminal 409 checkout_restart and stays terminal", async () => {
    const w = world({ piAttempt: 3, linkFailures: 5 });
    const r1 = await w.run(); const r2 = await w.run(); const r3 = await w.run();
    for (const r of [r1, r2, r3]) expect(r).toMatchObject({ status: 409, code: "checkout_restart" });
    expect(w.order.piAttempt).toBe(3); expect(livePaid(w.pis)).toBe(0); expect(w.calls.create).toBeLessThanOrEqual(1);
  });
  it("Q6 cap with a canceled linked PI: terminal 409, no new PI", async () => {
    const w = world({ piAttempt: 3, stored: "pi_s", storedStatus: "canceled" });
    const r = await w.run();
    expect(r).toMatchObject({ status: 409, code: "checkout_restart" }); expect(w.calls.create).toBe(0);
  });
  it("Q7 cancel that fails leaves the attempt alone (no clear without a cancel)", async () => {
    const w = world({ orphan: {}, linkFailures: 1, cancelThrowsOn: ["pi_orphan"] });
    const r = await w.run();
    expect(r).toMatchObject({ status: 500, code: "cancel_failed" }); expect(w.calls.note).toBe(0); expect(w.order.piAttempt).toBe(1);
  });
});
