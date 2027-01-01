import { describe, expect, it } from "vitest";
import type { PricedCartLine } from "./billing.ts";
import {
  CHECKOUT_ATTEMPT_FLAG_REMOVAL_DATE,
  DERIVED_CHECKOUT_WINDOW_MS,
  cartCheckoutFingerprint,
  cartCheckoutHttpBody,
  cartStripeIdempotencyKey,
  paymentIntentForCheckoutAttempt,
  checkoutAttemptRequired,
  readCheckoutAttemptFlag,
  classifyClaimError,
  decideCheckoutAttempt,
  derivedCheckoutKey,
  parseCheckoutAttemptId,
  runCartCheckout,
  type CartCheckoutIo,
  type CartPaymentIntent,
  type CheckoutOrder,
} from "./cartCheckout.ts";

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
  const orders = new Map<string, CheckoutOrder & { fingerprint: string; userId: string; createdAt: number }>();
  const byKey = new Map<string, { current: CartPaymentIntent; snapshot: CartPaymentIntent }>();
  let creates = 0;
  let seq = 0;
  const errors: { message: string; context: Record<string, string> }[] = [];
  const events: string[] = [];
  let linkFailures = 0;
  let noteFailures = 0;
  let succeedCreates = false;
  let claimChain = Promise.resolve();
  async function claimLocked(input: Parameters<CartCheckoutIo["claim"]>[0]): ReturnType<CartCheckoutIo["claim"]> {
    if (input.routeId === "bad-route") return { outcome: "route_invalid" };
    let attemptId = input.attemptId;
    if (!attemptId) {
      const sameCart = [...orders.values()]
        .filter((order) => order.userId === input.userId
          && order.fingerprint === input.fingerprint
          && order.routeId === input.routeId
          && order.attemptId.startsWith("drv:"))
        .sort((a, b) => b.createdAt - a.createdAt);
      const open = sameCart.find((order) => order.status === "pending_payment"
        && Date.now() - order.createdAt < DERIVED_CHECKOUT_WINDOW_MS);
      if (open) attemptId = open.attemptId;
      else {
        attemptId = await derivedCheckoutKey(
          input.userId,
          input.fingerprint,
          input.routeId,
          sameCart[0]?.id ?? "0",
          crypto.randomUUID(),
        );
      }
    }
    const key = `${input.userId}:${attemptId}`;
    const existing = orders.get(key);
    if (existing) {
      if (existing.fingerprint !== input.fingerprint
        || existing.subtotalCents !== input.subtotalCents
        || existing.routeId !== input.routeId) {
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
      attemptId,
      routeId: input.routeId,
      fingerprint: input.fingerprint,
      userId: input.userId,
      createdAt: Date.now() + seq,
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
      const hit = byKey.get(input.idempotencyKey);
      if (hit) return { ...hit.snapshot };
      creates += 1;
      events.push(`create:${creates}`);
      const current: CartPaymentIntent = {
        id: `pi_${creates}`,
        clientSecret: `pi_${creates}_secret_test`,
        status: "requires_payment_method",
        amount: input.amount,
      };
      const stored = { current, snapshot: { ...current } };
      if (succeedCreates) stored.current = { ...current, status: "succeeded" };
      byKey.set(input.idempotencyKey, stored);
      return { ...stored.snapshot };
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
      for (const order of orders.values()) {
        if (order.id === orderId) order.paymentIntentId = paymentIntentId;
      }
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
      events.push(`cancel:${id}`);
      for (const pi of byKey.values()) {
        if (pi.current.id === id) {
          pi.current.status = "canceled";
          pi.current.clientSecret = null;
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
    events,
    creates: () => creates,
    plant(idempotencyKey: string, intent: CartPaymentIntent) {
      byKey.set(idempotencyKey, { current: { ...intent }, snapshot: { ...intent } });
    },
    statusOf(id: string) {
      for (const pi of byKey.values()) if (pi.current.id === id) return pi.current.status;
      return null;
    },
    payable() {
      return [...byKey.values()].filter((pi) => pi.current.status !== "canceled" && pi.current.status !== "succeeded").map((pi) => pi.current.id);
    },
    failLinkOnce() {
      linkFailures = 1;
    },
    failNoteOnce() {
      noteFailures = 1;
    },
    cancelLinked() {
      for (const order of orders.values()) {
        if (!order.paymentIntentId) continue;
        for (const pi of byKey.values()) {
          if (pi.current.id === order.paymentIntentId) {
            pi.current.status = "canceled";
            pi.current.clientSecret = null;
          }
        }
      }
    },
    markSucceeded() {
      for (const pi of byKey.values()) {
        pi.current.status = "succeeded";
        pi.current.clientSecret = `${pi.current.id}_secret_test`;
      }
    },
    succeedOnCreate() {
      succeedCreates = true;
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

  it("finds this attempt in a customer PaymentIntent list and ignores another attempt", () => {
    const key = cartStripeIdempotencyKey(USER, ATTEMPT, 2);
    const found = paymentIntentForCheckoutAttempt([
      { id: "pi_other", metadata: { checkout_idempotency_key: cartStripeIdempotencyKey(USER, ATTEMPT, 1), checkout_pi_attempt: "1", retail_order_id: "ord_1" } },
      { id: "pi_decoy", metadata: { checkout_idempotency_key: "cart-other", checkout_pi_attempt: "2", retail_order_id: "ord_9" } },
      { id: "pi_orphan", metadata: { checkout_idempotency_key: key, checkout_pi_attempt: "2", retail_order_id: "ord_1" } },
    ], key);
    expect(found?.id).toBe("pi_orphan");
    expect(paymentIntentForCheckoutAttempt([
      { id: "pi_wrong_attempt", metadata: { checkout_idempotency_key: key, checkout_pi_attempt: "9" } },
    ], key)).toBeNull();
  });

  it("builds one Stripe key per user and attempt, and a new suffix only after a cancel", () => {
    expect(cartStripeIdempotencyKey(USER, ATTEMPT, 1)).toBe(`cart-${USER}-${ATTEMPT}`);
    expect(cartStripeIdempotencyKey(USER, ATTEMPT, 2)).toBe(`cart-${USER}-${ATTEMPT}-2`);
    expect(cartStripeIdempotencyKey("other", ATTEMPT, 1)).not.toBe(cartStripeIdempotencyKey(USER, ATTEMPT, 1));
    expect(cartCheckoutFingerprint([LINE])).toBe("wm1:2:348");
  });
});

describe("derived checkout key", () => {
  it("accepts only 1, true, 0, false, or unset", () => {
    expect(readCheckoutAttemptFlag(undefined)).toEqual({ ok: true, required: false });
    expect(readCheckoutAttemptFlag("")).toEqual({ ok: true, required: false });
    expect(readCheckoutAttemptFlag("0")).toEqual({ ok: true, required: false });
    expect(readCheckoutAttemptFlag("false")).toEqual({ ok: true, required: false });
    expect(readCheckoutAttemptFlag("1")).toEqual({ ok: true, required: true });
    expect(readCheckoutAttemptFlag(" TRUE ")).toEqual({ ok: true, required: true });
    expect(checkoutAttemptRequired("yes")).toBe(false);
    expect(readCheckoutAttemptFlag("yes").ok).toBe(false);
    expect(readCheckoutAttemptFlag("2").ok).toBe(false);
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

  it("puts the user in both keys and cannot look like a client uuid", async () => {
    expect(CHECKOUT_ATTEMPT_FLAG_REMOVAL_DATE).toBe("2027-02-01");
    const key = await derivedCheckoutKey(USER, cartCheckoutFingerprint([LINE]), null, "0", "nonce-a");
    const other = await derivedCheckoutKey("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", cartCheckoutFingerprint([LINE]), null, "0", "nonce-a");
    const again = await derivedCheckoutKey(USER, cartCheckoutFingerprint([LINE]), null, "0", "nonce-b");
    expect(again).not.toBe(key);
    expect(key.startsWith("drv:")).toBe(true);
    expect(key).not.toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/);
    expect(other).not.toBe(key);
    const stripeKey = cartStripeIdempotencyKey(USER, key, 1);
    expect(stripeKey).toBe(`cart-${USER}-${key}`);
    expect(stripeKey).toContain(USER);
  });

  it("keeps the full fingerprint instead of cutting it at 2000 characters", () => {
    const productId = "p".repeat(2500);
    const fingerprint = cartCheckoutFingerprint([{ ...LINE, productId }]);
    expect(fingerprint.length).toBeGreaterThan(2000);
    expect(fingerprint).not.toBe(cartCheckoutFingerprint([{ ...LINE, productId: `${productId}x` }]));
  });

  it("maps claim failures by error code", () => {
    expect(classifyClaimError("23505")).toBe("conflict");
    expect(classifyClaimError("23503")).toBe("route_invalid");
    expect(classifyClaimError("08006")).toBe("unavailable");
    expect(classifyClaimError("42501")).toBe("failed");
  });

  it("gives eight concurrent missing ids one order and one PaymentIntent", async () => {
    const mem = memoryIo();
    const input = { ...base, attemptId: null };
    const calls = await Promise.all(Array.from({ length: 8 }, () => runCartCheckout(input, mem.io)));
    expect(calls.every((call) => call.ok && call.retailOrderId === "ord_1")).toBe(true);
    expect(new Set(calls.map((call) => (call.ok ? call.paymentIntentId : ""))).size).toBe(1);
    expect(mem.orders.size).toBe(1);
    expect(mem.creates()).toBe(1);
    const stored = [...mem.orders.values()][0];
    if (!stored) throw new Error("missing order");
    expect(stored.attemptId.startsWith("drv:")).toBe(true);
    expect(stored.attemptId).not.toMatch(/^[0-9a-f]{8}-/);
  });

  it("starts a new order after payment, cancel, expiry, or a cart change", async () => {
    const mem = memoryIo();
    const input = { ...base, attemptId: null };
    const first = await runCartCheckout(input, mem.io);
    expect(first.ok).toBe(true);
    const paid = [...mem.orders.values()][0];
    if (!paid) throw new Error("missing order");
    paid.status = "paid";
    const again = await runCartCheckout(input, mem.io);
    expect(again.ok).toBe(true);
    if (!again.ok || !first.ok) return;
    expect(again.retailOrderId).not.toBe(first.retailOrderId);

    const canceled = [...mem.orders.values()].find((order) => order.id === again.retailOrderId);
    if (!canceled) throw new Error("missing order");
    canceled.status = "canceled";
    const afterCancel = await runCartCheckout(input, mem.io);
    expect(afterCancel.ok).toBe(true);
    if (!afterCancel.ok) return;
    expect(afterCancel.retailOrderId).not.toBe(again.retailOrderId);

    const aged = memoryIo();
    const agedFirst = await runCartCheckout(input, aged.io);
    expect(agedFirst.ok).toBe(true);
    const agedOrder = [...aged.orders.values()][0];
    if (!agedOrder) throw new Error("missing order");
    agedOrder.createdAt = Date.now() - DERIVED_CHECKOUT_WINDOW_MS - 1000;
    const expired = await runCartCheckout(input, aged.io);
    expect(expired.ok).toBe(true);
    if (!expired.ok || !agedFirst.ok) return;
    expect(expired.retailOrderId).not.toBe(agedFirst.retailOrderId);

    const changed = await runCartCheckout({
      ...input,
      subtotalCents: 348,
      items: [{ ...LINE, qty: 1 }],
    }, mem.io);
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    expect(changed.retailOrderId).not.toBe(afterCancel.retailOrderId);
    expect(mem.orders.size).toBe(4);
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
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.paymentIntentId).toBe("pi_2");
    expect(first.clientSecret).not.toContain("pi_1");
    expect(mem.creates()).toBe(2);
    expect(mem.orders.size).toBe(1);
    const retry = await runCartCheckout(base, mem.io);
    expect(retry.ok && retry.paymentIntentId).toBe("pi_2");
    expect(mem.creates()).toBe(2);
  });

  it("H1 does not return a canceled secret when the link and the note both fail", async () => {
    const mem = memoryIo();
    mem.failLinkOnce();
    mem.failNoteOnce();
    const result = await runCartCheckout(base, mem.io);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(500);
    expect(result.code).toBe("cancel_not_recorded");
    expect("clientSecret" in result).toBe(false);
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(mem.errors.length).toBe(1);
    const retry = await runCartCheckout(base, mem.io);
    expect(retry.ok).toBe(true);
    if (!retry.ok) return;
    expect(retry.paymentIntentId).toBe("pi_2");
    expect(retry.clientSecret).not.toContain("pi_1");
    expect(JSON.stringify(retry)).not.toContain("pi_1_secret");
  });

  it("B-220n rolls a derived checkout the same way when the clear fails", async () => {
    const mem = memoryIo();
    mem.failLinkOnce();
    mem.failNoteOnce();
    const input = { ...base, attemptId: null };
    const first = await runCartCheckout(input, mem.io);
    expect(first).toMatchObject({ ok: false, status: 500 });
    expect(JSON.stringify(first)).not.toContain("secret");
    const retry = await runCartCheckout(input, mem.io);
    expect(retry.ok).toBe(true);
    if (!retry.ok) return;
    expect(retry.paymentIntentId).toBe("pi_2");
    expect(retry.clientSecret).not.toContain("pi_1");
  });

  it("refuses a succeeded PaymentIntent that Stripe still replays as open", async () => {
    const mem = memoryIo();
    mem.succeedOnCreate();
    const result = await runCartCheckout(base, mem.io);
    expect(result).toMatchObject({ ok: false, status: 409, code: "already_paid" });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("returns 409 already_paid instead of a succeeded secret", async () => {
    const mem = memoryIo();
    const first = await runCartCheckout(base, mem.io);
    expect(first.ok).toBe(true);
    for (const order of mem.orders.values()) order.status = "pending_payment";
    const replay = await runCartCheckout(base, mem.io);
    expect(replay.ok).toBe(true);
    const stored = [...mem.orders.values()][0];
    if (!stored) throw new Error("missing order");
    stored.status = "paid";
    const paid = await runCartCheckout(base, mem.io);
    expect(paid).toMatchObject({ ok: false, status: 409, code: "already_paid", retailOrderId: stored.id });
    expect(cartCheckoutHttpBody(paid)).toEqual({ code: "already_paid", retailOrderId: stored.id });
    expect(JSON.stringify(cartCheckoutHttpBody(paid))).not.toContain("clientSecret");

    const open = memoryIo();
    await runCartCheckout(base, open.io);
    open.markSucceeded();
    const succeeded = await runCartCheckout(base, open.io);
    expect(succeeded).toMatchObject({ ok: false, status: 409, code: "already_paid" });
    expect(JSON.stringify(succeeded)).not.toContain("secret");
  });

  it("returns 503 for a database outage and 400 for a bad route", async () => {
    const outage = memoryIo();
    const original = outage.io.claim.bind(outage.io);
    outage.io.claim = async (input) => {
      if (input.attemptId === ATTEMPT) return { outcome: "unavailable", message: "connection refused" };
      return original(input);
    };
    const down = await runCartCheckout(base, outage.io);
    expect(down).toMatchObject({ ok: false, status: 503, code: "checkout_unavailable" });
    expect(outage.errors).toHaveLength(1);

    const routed = memoryIo();
    const bad = await runCartCheckout({ ...base, routeId: "bad-route" }, routed.io);
    expect(bad).toMatchObject({ ok: false, status: 400, code: "route_invalid" });
    expect(routed.orders.size).toBe(0);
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
    expect(cartCheckoutHttpBody(changed)).toEqual({ code: "checkout_conflict" });
    const other = await runCartCheckout({ ...base, userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }, mem.io);
    expect(other.ok).toBe(true);
    expect(mem.orders.size).toBe(2);
    expect(mem.creates()).toBe(2);
  });

  it("R5 a late clear resumes the other retry's live PaymentIntent", async () => {
    const mem = memoryIo();
    const opened = await runCartCheckout(base, mem.io);
    expect(opened.ok).toBe(true);
    mem.cancelLinked();
    let calls = 0;
    let releaseLinked = () => {};
    const linked = new Promise<void>((resolve) => {
      releaseLinked = resolve;
    });
    const note = mem.io.noteCanceledPaymentIntent.bind(mem.io);
    const link = mem.io.linkPaymentIntent.bind(mem.io);
    mem.io.noteCanceledPaymentIntent = async (orderId, expectedPaymentIntentId, expectedAttempt) => {
      const n = ++calls;
      if (n > 1) await linked;
      return note(orderId, expectedPaymentIntentId, expectedAttempt);
    };
    mem.io.linkPaymentIntent = async (orderId, paymentIntentId) => {
      const result = await link(orderId, paymentIntentId);
      releaseLinked();
      return result;
    };
    const [left, right] = await Promise.all([
      runCartCheckout(base, mem.io),
      runCartCheckout(base, mem.io),
    ]);
    expect(left.ok).toBe(true);
    expect(right.ok).toBe(true);
    if (!left.ok || !right.ok) return;
    expect(left.paymentIntentId).toBe(right.paymentIntentId);
    expect(left.clientSecret).toBe(right.clientSecret);
    expect(mem.creates()).toBe(2);
    const live = [...mem.orders.values()][0];
    expect(live?.paymentIntentId).toBe(left.paymentIntentId);
    expect(live?.piAttempt).toBe(2);
  });

  it("R6 six concurrent retries after a cancel leave one live PaymentIntent", async () => {
    const mem = memoryIo();
    await runCartCheckout(base, mem.io);
    mem.cancelLinked();
    const calls = await Promise.all(Array.from({ length: 6 }, () => runCartCheckout(base, mem.io)));
    const live = calls.filter((call) => call.ok);
    expect(live.length).toBeGreaterThan(0);
    expect(new Set(live.map((call) => (call.ok ? call.paymentIntentId : ""))).size).toBe(1);
    expect(mem.creates()).toBe(2);
    expect([...mem.orders.values()][0]?.piAttempt).toBeLessThanOrEqual(3);
  });

  it("cancels an orphan PaymentIntent at attempt 2 before rolling, and leaves one payable PaymentIntent", async () => {
    const mem = memoryIo();
    const opened = await runCartCheckout(base, mem.io);
    expect(opened.ok).toBe(true);
    const order = [...mem.orders.values()][0];
    expect(order).toBeTruthy();
    if (!order) return;
    mem.cancelLinked();
    order.piAttempt = 2;
    order.paymentIntentId = null;
    const key = cartStripeIdempotencyKey(USER, ATTEMPT, 2);
    mem.plant(key, {
      id: "pi_orphan",
      clientSecret: "pi_orphan_secret_test",
      status: "requires_payment_method",
      amount: 696,
    });
    mem.failLinkOnce();
    mem.events.length = 0;
    const result = await runCartCheckout(base, mem.io);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(mem.statusOf("pi_orphan")).toBe("canceled");
    expect(mem.payable()).toEqual([result.paymentIntentId]);
    expect(result.paymentIntentId).not.toBe("pi_orphan");
    const canceledAt = mem.events.indexOf("cancel:pi_orphan");
    const createdAt = mem.events.findIndex((event) => event.startsWith("create:"));
    expect(canceledAt).toBeGreaterThanOrEqual(0);
    expect(createdAt).toBeGreaterThan(canceledAt);
  });

  it("returns a terminal 409 once the attempt counter is at the cap", async () => {
    const mem = memoryIo();
    await runCartCheckout(base, mem.io);
    mem.cancelLinked();
    const second = await runCartCheckout(base, mem.io);
    expect(second.ok).toBe(true);
    mem.cancelLinked();
    const third = await runCartCheckout(base, mem.io);
    expect(third.ok).toBe(true);
    mem.cancelLinked();
    const capped = await runCartCheckout(base, mem.io);
    expect(capped).toMatchObject({
      ok: false,
      status: 409,
      code: "checkout_restart",
      message: "This checkout was canceled. Start a new checkout.",
    });
    expect(mem.creates()).toBe(3);
    expect([...mem.orders.values()][0]?.piAttempt).toBe(3);
  });
});
