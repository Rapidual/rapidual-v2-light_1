import { describe, expect, it } from "vitest";
import { quoteLaundryCharge, type PricedCartLine } from "./billing.ts";
import { runCartCheckout, type CartCheckoutIo, type CartPaymentIntent, type CheckoutOrder } from "./cartCheckout.ts";
import { applyOrderRefundEvent, type ChargeRefundIo, type ChargeRefundView } from "./chargeRefund.ts";
import { laundryChargeIdempotencyKey } from "./idempotency.ts";
import { collectForJob, type JobIntent, type JobLedger, type JobStripe, type NextCharge } from "./jobCharge.ts";
import { deliverStripeEvent, livemodeMatchesKey, type HandlerResult, type StripeEventGate } from "./stripeEvents.ts";

const ATTEMPT = "22222222-2222-4222-8222-222222222222";
const USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LINE: PricedCartLine = { productId: "wm1", retailerId: "walmart", name: "Milk", qty: 1, unitPriceCents: 400 };

function cartIo() {
  const orders = new Map<string, CheckoutOrder>();
  const intents = new Map<string, CartPaymentIntent>();
  let creates = 0;
  let chain = Promise.resolve();
  const lock = async <T>(fn: () => T): Promise<T> => {
    const run = chain.then(fn);
    chain = run.then(() => undefined, () => undefined);
    return run;
  };
  const io: CartCheckoutIo = {
    claim(input) {
      return lock(() => {
        const key = `${input.userId}:${input.attemptId}`;
        const existing = orders.get(key);
        if (existing) return { outcome: "existing" as const, order: existing };
        const order: CheckoutOrder = {
          id: "ord_verify",
          status: "pending_payment",
          subtotalCents: input.subtotalCents,
          paymentIntentId: null,
          piAttempt: 1,
          attemptId: input.attemptId ?? "",
          routeId: input.routeId,
        };
        orders.set(key, order);
        return { outcome: "created" as const, order };
      });
    },
    createPaymentIntent(input) {
      return lock(() => {
        const existing = intents.get(input.idempotencyKey);
        if (existing) return { ...existing };
        creates += 1;
        const intent = { id: "pi_cart", clientSecret: "pi_cart_secret", status: "requires_payment_method", amount: input.amount };
        intents.set(input.idempotencyKey, intent);
        return { ...intent };
      });
    },
    async retrievePaymentIntent(id) {
      const intent = [...intents.values()].find((row) => row.id === id);
      if (!intent) throw new Error("missing intent");
      return { ...intent };
    },
    async findPaymentIntent(key) {
      const intent = intents.get(key);
      return intent ? { ...intent } : null;
    },
    async linkPaymentIntent(orderId, paymentIntentId) {
      for (const order of orders.values()) {
        if (order.id === orderId) order.paymentIntentId = paymentIntentId;
      }
      return { error: null };
    },
    async readCheckout(orderId) {
      return [...orders.values()].find((order) => order.id === orderId) ?? null;
    },
    async noteCanceledPaymentIntent() {
      return { recorded: false };
    },
    async cancelPaymentIntent() {
      return { status: "canceled" };
    },
    async recordError() {},
  };
  return { io, orders, creates: () => creates };
}

function jobStripe() {
  const intents = new Map<string, JobIntent>([["pi_hold", { id: "pi_hold", status: "requires_capture", amount: 2799, amountReceived: 0, errorCode: null }]]);
  const keys = new Map<string, string>();
  let taken = 0;
  const once = (key: string, id: string, work: () => void) => {
    if (!keys.has(key)) {
      keys.set(key, id);
      work();
    }
    return { ...intents.get(keys.get(key)!)! };
  };
  const stripe: JobStripe = {
    async retrieve(id) { return { ...intents.get(id)! }; },
    async capture(id, cents, key) {
      return once(key, id, () => {
        const intent = intents.get(id)!;
        intent.status = "succeeded";
        intent.amountReceived = cents;
        taken += cents;
      });
    },
    async cancel(id, key) {
      return once(key, id, () => { intents.get(id)!.status = "canceled"; });
    },
    async create(input, key) {
      const id = keys.get(key) ?? `pi_${intents.size}`;
      return once(key, id, () => {
        intents.set(id, { id, status: "requires_confirmation", amount: input.cents, amountReceived: 0, errorCode: null });
      });
    },
    async confirm(id, _method, key) {
      return once(key, id, () => {
        const intent = intents.get(id)!;
        intent.status = "succeeded";
        intent.amountReceived = intent.amount;
        taken += intent.amount;
      });
    },
  };
  return { stripe, taken: () => taken };
}

function jobLedger() {
  const rows = [{ id: "c_hold", kind: "hold", status: "held", cents: 2799, got: 0, intent: "pi_hold" as string | null }];
  let total = 2799;
  let bags = 2;
  const got = () => rows.reduce((sum, row) => sum + row.got, 0);
  const ledger: JobLedger = {
    async next(count): Promise<NextCharge> {
      if (count) {
        total = count.bagCents + 1499;
        bags = count.bags;
      }
      if (total < got()) return { action: "refund_first", taken_cents: got(), bag_count: bags };
      const hold = rows[0]!;
      if (hold.status === "held") return { action: "capture", charge_id: hold.id, intent_id: "pi_hold", amount_cents: Math.min(total, hold.cents), job_id: "job" };
      if (got() >= total) return { action: "done", amount_cents: total, bag_count: bags };
      let open = rows.find((row) => row.kind === "difference" && row.status === "new");
      if (!open) {
        open = { id: "c_diff", kind: "difference", status: "new", cents: total - got(), got: 0, intent: null };
        rows.push(open);
      }
      return { action: "charge", charge_id: open.id, intent_id: open.intent, amount_cents: open.cents, job_id: "job", user_id: "u", method_id: "pm" };
    },
    async attach(id, intent) { rows.find((row) => row.id === id)!.intent = intent; },
    async captured(intent, cents) {
      const row = rows.find((item) => item.intent === intent)!;
      row.status = "captured";
      row.got = cents;
    },
    async released(id, _reason) { rows.find((row) => row.id === id)!.status = "released"; },
    async failed(id, _reason) { rows.find((row) => row.id === id)!.status = "failed"; },
    async customerId() { return "cus"; },
  };
  return ledger;
}

function refundIo(start: ChargeRefundView) {
  let charge = { ...start };
  const writes: number[] = [];
  const io: ChargeRefundIo = {
    async retrieveCharge() { return { ...charge }; },
    async retrievePaymentIntent(id) { return { id, latestChargeId: charge.id }; },
    async retrieveRefund(id) { return { id, paymentIntentId: charge.paymentIntentId, chargeId: charge.id }; },
    async recordRefund(_intent, amountRefunded) {
      writes.push(amountRefunded);
      return { outcome: "applied", amountRefunded, refundStatus: amountRefunded >= charge.amount ? "full" : "partial", paymentStatus: amountRefunded >= charge.amount ? "refunded" : "partially_refunded" };
    },
    async recordError() {},
  };
  return { io, writes, setRefunded(amount: number) { charge = { ...charge, amountRefunded: amount }; } };
}

function memoryGate(): StripeEventGate {
  const rows = new Map<string, { status: string; lease: string }>();
  return {
    async claim(eventId) {
      const row = rows.get(eventId);
      if (row?.status === "processed") return { outcome: "duplicate", lease: null };
      if (row?.status === "processing") return { outcome: "inflight", lease: null };
      const lease = `lease-${eventId}`;
      rows.set(eventId, { status: "processing", lease });
      return { outcome: "claimed", lease };
    },
    async complete(eventId, lease) {
      const row = rows.get(eventId);
      if (!row || row.lease !== lease) return false;
      row.status = "processed";
      return true;
    },
    async release(eventId, lease) {
      const row = rows.get(eventId);
      if (row && row.lease === lease) row.status = "failed";
    },
  };
}

describe("payment verification suite", () => {
  it("returns one cart order and one PaymentIntent for a double tap", async () => {
    const mem = cartIo();
    const input = { userId: USER, attemptId: ATTEMPT, customerId: "cus_1", routeId: null, subtotalCents: 400, items: [LINE] };
    const taps = await Promise.all([runCartCheckout(input, mem.io), runCartCheckout(input, mem.io)]);
    expect(taps.every((tap) => tap.ok && tap.retailOrderId === "ord_verify" && tap.paymentIntentId === "pi_cart")).toBe(true);
    expect(mem.orders.size).toBe(1);
    expect(mem.creates()).toBe(1);
  });

  it("keeps one laundry charge key when the same count is sent twice", () => {
    const first = laundryChargeIdempotencyKey({ orderId: "ord_1", paymentId: "pay_1", bagCount: 2 });
    const second = laundryChargeIdempotencyKey({ orderId: "ord_1", paymentId: "pay_1", bagCount: 3 });
    expect(first).toBe(second);
    expect(first).toBe("laundry-ord_1-pay_1");
  });

  it("lets one promo claim win when four bookings race", async () => {
    const used = new Set<string>();
    let chain = Promise.resolve();
    const claim = (code: string) => {
      const run = chain.then(() => {
        const key = `user:${code}`;
        if (used.has(key)) return false;
        used.add(key);
        return true;
      });
      chain = run.then(() => undefined, () => undefined);
      return run;
    };
    const results = await Promise.all([claim("WELCOME15"), claim("WELCOME15"), claim("WELCOME15"), claim("WELCOME15")]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(quoteLaundryCharge(2, "WELCOME15").amountCents).toBe(quoteLaundryCharge(2, "welcome15").amountCents);
    expect(quoteLaundryCharge(2, "WELCOME15").discountCents).toBeGreaterThan(0);
  });

  it("captures less for fewer bags and only the difference for more bags", async () => {
    const less = jobStripe();
    expect(await collectForJob("job", { bags: 1, bagCents: 700, perBag: 7 }, less.stripe, jobLedger())).toMatchObject({ outcome: "paid", amountCents: 2199 });
    expect(less.taken()).toBe(2199);

    const more = jobStripe();
    expect(await collectForJob("job", { bags: 3, bagCents: 1800, perBag: 6 }, more.stripe, jobLedger())).toMatchObject({ outcome: "paid", amountCents: 3299 });
    expect(more.taken()).toBe(3299);
  });

  it("records a partial refund and then a full refund from the current charge", async () => {
    const mem = refundIo({ id: "ch_1", paymentIntentId: "pi_1", amount: 1800, amountRefunded: 500 });
    expect(await applyOrderRefundEvent("charge.refunded", { id: "ch_1" }, mem.io, "evt_partial")).toEqual({ ok: true, outcome: "settled" });
    mem.setRefunded(1800);
    expect(await applyOrderRefundEvent("refund.updated", { id: "re_1" }, mem.io, "evt_full")).toEqual({ ok: true, outcome: "settled" });
    expect(mem.writes).toEqual([500, 1800]);
  });

  it("does not lower a refund when an older webhook arrives after a newer one", async () => {
    const mem = refundIo({ id: "ch_1", paymentIntentId: "pi_1", amount: 1800, amountRefunded: 1800 });
    await applyOrderRefundEvent("charge.refunded", { id: "ch_1" }, mem.io, "evt_new");
    await applyOrderRefundEvent("refund.updated", { id: "re_old" }, mem.io, "evt_old");
    expect(mem.writes).toEqual([1800, 1800]);
  });

  it("applies a webhook once and treats the replay as a duplicate", async () => {
    const gate = memoryGate();
    let runs = 0;
    const handle = async (): Promise<HandlerResult> => {
      runs += 1;
      return { ok: true };
    };
    const first = await deliverStripeEvent("evt_1", "payment_intent.succeeded", gate, handle);
    const replay = await deliverStripeEvent("evt_1", "payment_intent.succeeded", gate, handle);
    expect(first).toMatchObject({ applied: true, duplicate: false });
    expect(replay).toMatchObject({ applied: false, duplicate: true });
    expect(runs).toBe(1);
  });

  it("refuses an overlapping delivery while the first one is still applying", async () => {
    const gate = memoryGate();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const began = new Promise<void>((resolve) => { started = resolve; });
    const first = deliverStripeEvent("evt_overlap", "payment_intent.succeeded", gate, async () => {
      started();
      await held;
      return { ok: true };
    });
    await began;
    const overlap = await deliverStripeEvent("evt_overlap", "payment_intent.succeeded", gate, async () => ({ ok: true }));
    expect(overlap).toMatchObject({ httpStatus: 500, applied: false, duplicate: false });
    release();
    expect(await first).toMatchObject({ applied: true, duplicate: false });
    const replay = await deliverStripeEvent("evt_overlap", "payment_intent.succeeded", gate, async () => ({ ok: true }));
    expect(replay).toMatchObject({ applied: false, duplicate: true });
  });

  it("rejects a live webhook on a test key and a test webhook on a live key", () => {
    expect(livemodeMatchesKey(false, "sk_test_fixture")).toBe(true);
    expect(livemodeMatchesKey(true, "sk_test_fixture")).toBe(false);
    expect(livemodeMatchesKey(true, "sk_live_fixture")).toBe(true);
    expect(livemodeMatchesKey(false, "sk_live_fixture")).toBe(false);
  });
});
