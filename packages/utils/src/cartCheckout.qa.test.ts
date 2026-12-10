// QA tests for PR #32 packages/utils/src/cartCheckout.ts. Copy to packages/utils/src/ (vitest). Mock mimics REAL Stripe idempotency:
// a replay of the same key returns the ORIGINAL response snapshot (status requires_payment_method + client_secret), even after the PI was canceled
// (verified against the Stripe test API: stripe-probe.out line "create #2, SAME key after the PI was canceled").
// "it.fails" tests are known defects (B-220 and B-221 proposed): flip to "it" when fixed.
import { describe, expect, it } from "vitest";
import { runCartCheckout, type CartCheckoutIo, type CartPaymentIntent, type CheckoutOrder } from "./cartCheckout";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ATT = "11111111-1111-4111-8111-111111111111";
const LINE = { productId: "wm1", retailerId: "walmart", name: "Milk", qty: 2, unitPriceCents: 348 };
function world(opts: { noteFails?: boolean } = {}) {
  let order: (CheckoutOrder & { fp: string }) | null = null;
  const live = new Map<string, CartPaymentIntent>();      // current PI state at Stripe
  const snap = new Map<string, CartPaymentIntent>();      // idempotency snapshots (first response)
  let n = 0, linkFail = 0; const errors: string[] = [];
  const io: CartCheckoutIo = {
    async claim(i) { if (order) return order.fp !== i.fingerprint ? { outcome: "conflict" } : { outcome: "existing", order }; order = { id: "ord_1", status: "pending_payment", subtotalCents: i.subtotalCents, paymentIntentId: null, piAttempt: 1, fp: i.fingerprint }; return { outcome: "created", order }; },
    async createPaymentIntent(i) { const hit = snap.get(i.idempotencyKey); if (hit) return { ...hit }; n += 1; const pi = { id: "pi_" + n, clientSecret: "pi_" + n + "_secret", status: "requires_payment_method", amount: i.amount }; live.set(pi.id, pi); snap.set(i.idempotencyKey, { ...pi }); return { ...pi }; },
    async retrievePaymentIntent(id) { return { ...(live.get(id) as CartPaymentIntent) }; },
    async linkPaymentIntent(_o, id) { if (linkFail > 0) { linkFail -= 1; return { error: "db down" }; } order!.paymentIntentId = id; return { error: null }; },
    async readCheckout() { return order; },
    async noteCanceledPaymentIntent() { if (opts.noteFails) return 0; order!.paymentIntentId = null; order!.piAttempt += 1; return order!.piAttempt; },
    async cancelPaymentIntent(id) { live.get(id)!.status = "canceled"; return { status: "canceled" }; },
    async recordError(m) { errors.push(m); },
  };
  return { io, live, errors, failLinkOnce() { linkFail = 1; }, order: () => order };
}
const input = { userId: USER, attemptId: ATT, customerId: "cus_1", routeId: null, subtotalCents: 696, items: [LINE] };
describe("QA: PR 32 cart checkout", () => {
  it("normal restart: link fails once, note_canceled works -> retry returns a LIVE PI under a new key", async () => {
    const w = world(); w.failLinkOnce();
    const a = await runCartCheckout(input, w.io); expect(a.ok).toBe(false);
    const b = await runCartCheckout(input, w.io);
    expect(b.ok && w.live.get(b.paymentIntentId)!.status).toBe("requires_payment_method");
  });
  it.fails("B-220: link fails AND note_canceled fails (DB outage) -> retry must not return the canceled PI's secret", async () => {
    const w = world({ noteFails: true }); w.failLinkOnce();
    await runCartCheckout(input, w.io);
    const b = await runCartCheckout(input, w.io);
    expect(b.ok && w.live.get(b.paymentIntentId)!.status === "canceled").toBe(false);   // today: true (canceled PI handed out)
  });
  it.fails("B-221: replay after the PI succeeded (order paid) must not return a client secret", async () => {
    const w = world(); const a = await runCartCheckout(input, w.io); expect(a.ok).toBe(true);
    if (a.ok) { w.live.get(a.paymentIntentId)!.status = "succeeded"; w.order()!.status = "paid"; }
    const b = await runCartCheckout(input, w.io);
    expect(b.ok).toBe(false);   // expected e.g. 409 already_paid; today: 200 + secret
  });
});
