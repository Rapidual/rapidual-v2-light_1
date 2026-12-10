/**
 * One checkout attempt, one retail order, one live PaymentIntent.
 * A current client generates the attempt id and reuses it on every retry.
 * It is not derived from the order id, because that id does not exist yet.
 * A build-6 client omits the id. The server then derives one sha256 from the
 * user, the priced cart, and a version, and uses that same string as the
 * unique checkout key and the Stripe idempotency key.
 */

import type { PricedCartLine } from "./billing";
import { redactSensitiveText } from "./redact";

/** UUID version 4. A missing id is legacy unless enforcement is on. */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CheckoutAttemptParse =
  | { ok: true; id: string }
  | { ok: false; code: "idempotency_key_required" | "idempotency_key_invalid" | "idempotency_key_mismatch" };

export function parseCheckoutAttemptId(body: unknown, header: string | null | undefined): CheckoutAttemptParse {
  const fromBody = typeof body === "string" ? body.trim() : "";
  const fromHeader = typeof header === "string" ? header.trim() : "";
  if (!fromBody && !fromHeader) return { ok: false, code: "idempotency_key_required" };
  if (fromBody && fromHeader && fromBody.toLowerCase() !== fromHeader.toLowerCase()) {
    return { ok: false, code: "idempotency_key_mismatch" };
  }
  const id = (fromBody || fromHeader).toLowerCase();
  if (!UUID_V4.test(id)) return { ok: false, code: "idempotency_key_invalid" };
  return { ok: true, id };
}

export type CheckoutAttemptDecision =
  | { ok: true; mode: "client"; id: string }
  | { ok: true; mode: "legacy" }
  | { ok: false; code: "idempotency_key_required" | "idempotency_key_invalid" | "idempotency_key_mismatch"; message: string };

/**
 * Enforcement defaults off. A missing id takes the legacy path.
 * A present but malformed id is always rejected.
 */
export function decideCheckoutAttempt(parsed: CheckoutAttemptParse, requireAttemptId: boolean): CheckoutAttemptDecision {
  if (parsed.ok) return { ok: true, mode: "client", id: parsed.id };
  if (parsed.code === "idempotency_key_required" && !requireAttemptId) return { ok: true, mode: "legacy" };
  const message = parsed.code === "idempotency_key_required"
    ? "Send checkoutAttemptId, a UUID you reuse if this checkout is retried."
    : "checkoutAttemptId must be one UUID for this checkout.";
  return { ok: false, code: parsed.code, message };
}

/** True only when REQUIRE_CHECKOUT_ATTEMPT_ID is explicitly on. Unset is off. */
export function checkoutAttemptRequired(flag: string | undefined | null): boolean {
  const value = (flag ?? "").trim().toLowerCase();
  return value === "1" || value === "true";
}

/**
 * Deterministic key for a client that does not send checkoutAttemptId.
 * The same user, cart, route, and version always hash to the same legacy:sha256.
 * That string is the unique checkout value and the Stripe idempotency key.
 * `version` is the previous settled order for this cart, or "0" when there is none.
 * Build 6 has no cart row, so there is no cart updated_at to include.
 */
export async function legacyCheckoutKey(
  userId: string,
  items: readonly PricedCartLine[],
  version: string,
  routeId: string | null,
): Promise<string> {
  const payload = `${userId}\n${routeId ?? ""}\n${cartCheckoutFingerprint(items)}\n${version}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `legacy:${hex}`;
}

/** Stable Stripe idempotency key. The suffix changes only after a canceled PaymentIntent. */
export function cartStripeIdempotencyKey(userId: string, attemptId: string, piAttempt: number): string {
  const base = attemptId.startsWith("legacy:") ? attemptId : `cart-${userId}-${attemptId}`;
  return piAttempt > 1 ? `${base}-${piAttempt}` : base;
}

export function cartCheckoutFingerprint(items: readonly PricedCartLine[]): string {
  return items
    .map((line) => `${line.productId}:${line.qty}:${line.unitPriceCents}`)
    .sort()
    .join("|")
    .slice(0, 2000);
}

export interface CartPaymentIntent {
  id: string;
  clientSecret: string | null;
  status: string;
  amount: number;
}

export interface CheckoutOrder {
  id: string;
  status: string;
  subtotalCents: number;
  paymentIntentId: string | null;
  piAttempt: number;
}

export interface CartCheckoutIo {
  claim(input: {
    userId: string;
    attemptId: string;
    routeId: string | null;
    subtotalCents: number;
    fingerprint: string;
    items: PricedCartLine[];
  }): Promise<
    | { outcome: "created" | "existing"; order: CheckoutOrder }
    | { outcome: "conflict" }
    | { outcome: "invalid" }
  >;
  createPaymentIntent(input: {
    amount: number;
    customerId: string;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }): Promise<CartPaymentIntent>;
  retrievePaymentIntent(id: string): Promise<CartPaymentIntent>;
  linkPaymentIntent(orderId: string, paymentIntentId: string): Promise<{ error: string | null }>;
  readCheckout(orderId: string): Promise<CheckoutOrder | null>;
  /** After Stripe canceled the PaymentIntent. Clears it and advances the key suffix. */
  noteCanceledPaymentIntent(orderId: string): Promise<number>;
  cancelPaymentIntent(id: string): Promise<{ status: string }>;
  recordError(message: string, context: Record<string, string>): Promise<void>;
}

export type CartCheckoutResult =
  | { ok: true; status: 200; retailOrderId: string; clientSecret: string; amountCents: number; paymentIntentId: string }
  | { ok: false; status: number; code: string; message: string; paymentCancelled?: boolean };

export async function runCartCheckout(
  input: {
    userId: string;
    attemptId: string;
    customerId: string;
    routeId: string | null;
    subtotalCents: number;
    items: PricedCartLine[];
  },
  io: CartCheckoutIo,
): Promise<CartCheckoutResult> {
  const fingerprint = cartCheckoutFingerprint(input.items);
  const claim = await io.claim({ ...input, fingerprint });
  if (claim.outcome === "invalid") {
    return { ok: false, status: 400, code: "idempotency_key_invalid", message: "Send a UUID checkoutAttemptId." };
  }
  if (claim.outcome === "conflict") {
    return {
      ok: false,
      status: 409,
      code: "checkout_conflict",
      message: "That checkout id was already used for a different cart. Start a new checkout.",
    };
  }
  if (claim.order.status === "canceled") {
    return {
      ok: false,
      status: 409,
      code: "checkout_restart",
      message: "This checkout was canceled. Start a new checkout.",
    };
  }
  if (claim.order.paymentIntentId) {
    return resume(input, claim.order, io);
  }
  return createAndLink(input, claim.order, io);
}

async function resume(
  input: { userId: string; attemptId: string; customerId: string },
  order: CheckoutOrder,
  io: CartCheckoutIo,
): Promise<CartCheckoutResult> {
  let intent: CartPaymentIntent;
  try {
    intent = await io.retrievePaymentIntent(order.paymentIntentId as string);
  } catch (error) {
    await log(io, error, order.id, order.paymentIntentId);
    return { ok: false, status: 500, code: "payment_retrieve_failed", message: "Could not load the payment. Retry this checkout." };
  }
  if (intent.status === "canceled" || !intent.clientSecret) {
    const cleared = await clearCanceled(order, intent, io);
    if (!("cleared" in cleared)) return cleared;
    const fresh = await io.readCheckout(order.id);
    if (!fresh || fresh.paymentIntentId) {
      return { ok: false, status: 500, code: "checkout_restart", message: "Retry this checkout." };
    }
    return createAndLink(input, fresh, io);
  }
  if (intent.amount !== order.subtotalCents) {
    await log(io, "stored PaymentIntent amount does not match the order", order.id, intent.id);
    return { ok: false, status: 500, code: "amount_mismatch", message: "This checkout could not be resumed." };
  }
  return ok(order, intent);
}

async function createAndLink(
  input: { userId: string; attemptId: string; customerId: string },
  order: CheckoutOrder,
  io: CartCheckoutIo,
): Promise<CartCheckoutResult> {
  const idempotencyKey = cartStripeIdempotencyKey(input.userId, input.attemptId, order.piAttempt);
  let intent: CartPaymentIntent;
  try {
    intent = await io.createPaymentIntent({
      amount: order.subtotalCents,
      customerId: input.customerId,
      idempotencyKey,
      metadata: {
        kind: "cart",
        user_id: input.userId,
        retail_order_id: order.id,
        amount_cents: String(order.subtotalCents),
      },
    });
  } catch (error) {
    await log(io, error, order.id, null);
    return { ok: false, status: 500, code: "payment_create_failed", message: "Could not start the payment. Retry this checkout." };
  }
  if (intent.status === "canceled" || !intent.clientSecret) {
    const cleared = await clearCanceled(order, intent, io);
    if (!("cleared" in cleared)) return cleared;
    return {
      ok: false,
      status: 500,
      code: "checkout_restart",
      paymentCancelled: true,
      message: "The payment was canceled before it could be saved. Retry this checkout.",
    };
  }
  let linked: { error: string | null };
  try {
    linked = await io.linkPaymentIntent(order.id, intent.id);
  } catch (error) {
    await log(io, error, order.id, intent.id);
    return { ok: false, status: 500, code: "payment_link_failed", message: "Could not save the payment. Retry this checkout." };
  }
  if (!linked.error) return ok(order, intent);
  const fresh = await io.readCheckout(order.id);
  if (fresh?.paymentIntentId === intent.id) return ok(order, intent);
  const cleared = await clearCanceled(order, intent, io);
  if (!("cleared" in cleared)) return cleared;
  return {
    ok: false,
    status: 500,
    code: "checkout_restart",
    paymentCancelled: true,
    message: "The payment was canceled before it could be saved. Retry this checkout.",
  };
}

/** Cancels the PaymentIntent and advances the key. Does not return its client secret. */
async function clearCanceled(
  order: CheckoutOrder,
  intent: CartPaymentIntent,
  io: CartCheckoutIo,
): Promise<{ cleared: true } | CartCheckoutResult> {
  let status = intent.status;
  if (status !== "canceled") {
    try {
      status = (await io.cancelPaymentIntent(intent.id)).status;
    } catch (error) {
      await log(io, error, order.id, intent.id);
      return {
        ok: false,
        status: 500,
        code: "cancel_failed",
        paymentCancelled: false,
        message: "The payment could not be canceled. Nothing new was charged.",
      };
    }
  }
  if (status !== "canceled") {
    await log(io, `cancel returned ${status}`, order.id, intent.id);
    return {
      ok: false,
      status: 500,
      code: "cancel_failed",
      paymentCancelled: false,
      message: "The payment could not be canceled. Nothing new was charged.",
    };
  }
  await io.noteCanceledPaymentIntent(order.id);
  return { cleared: true };
}

function ok(order: CheckoutOrder, intent: CartPaymentIntent): CartCheckoutResult {
  return {
    ok: true,
    status: 200,
    retailOrderId: order.id,
    clientSecret: intent.clientSecret as string,
    amountCents: order.subtotalCents,
    paymentIntentId: intent.id,
  };
}

async function log(io: CartCheckoutIo, error: unknown, orderId: string, paymentIntentId: string | null): Promise<void> {
  const message = redactSensitiveText(error instanceof Error ? error.message : String(error));
  try {
    await io.recordError(message, {
      order_id: orderId,
      ...(paymentIntentId ? { payment_intent_id: paymentIntentId } : {}),
    });
  } catch {
    // The checkout result still reports the failure.
  }
}
