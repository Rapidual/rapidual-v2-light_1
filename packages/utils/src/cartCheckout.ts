/**
 * One checkout attempt, one retail order, one live PaymentIntent.
 * A current client generates the attempt id and reuses it on every retry.
 * It is not derived from the order id, because that id does not exist yet.
 *
 * A build-6 client omits the id. claim_retail_checkout then derives drv:<sha256>
 * inside its lock from the user, the cart fingerprint, the route, and the last
 * terminal or expired order. That string is the unique key. The Stripe key is
 * cart-<user id>-<attempt id>. Remove this path on 2027-02-01, when
 * REQUIRE_CHECKOUT_ATTEMPT_ID is turned on.
 */

/** Compat path is removed on this date. The flag stays off until then. */
export const CHECKOUT_ATTEMPT_FLAG_REMOVAL_DATE = "2027-02-01";

/** A pending derived checkout is reused only inside this window. */
export const DERIVED_CHECKOUT_WINDOW_MS = 30 * 60 * 1000;

/** checkout_pi_attempt stops here. A lost clear never rolls another PaymentIntent. */
export const CHECKOUT_PI_ATTEMPT_CAP = 3;

export type CanceledPaymentNote =
  | { recorded: false }
  | { recorded: true; cleared: true; piAttempt: number }
  | { recorded: true; cleared: false; paymentIntentId: string | null; piAttempt: number; terminal?: boolean };

import type { PricedCartLine } from "./billing.ts";
import { redactSensitiveText } from "./redact.ts";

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

/**
 * REQUIRE_CHECKOUT_ATTEMPT_ID is read on every request.
 * 1 or true requires a client UUID. 0, false, or unset keeps the derived path.
 * Any other value is a misconfiguration: log it and refuse the request.
 * Remove the derived path on 2027-02-01.
 */
export function readCheckoutAttemptFlag(
  flag: string | undefined | null,
): { ok: true; required: boolean } | { ok: false; message: string } {
  if (flag == null || flag.trim() === "") return { ok: true, required: false };
  const value = flag.trim().toLowerCase();
  if (value === "1" || value === "true") return { ok: true, required: true };
  if (value === "0" || value === "false") return { ok: true, required: false };
  return {
    ok: false,
    message: `REQUIRE_CHECKOUT_ATTEMPT_ID must be 1, true, 0, false, or unset. Received "${flag.trim()}".`,
  };
}

/** True only when the flag is 1 or true. Invalid values are not treated as off. */
export function checkoutAttemptRequired(flag: string | undefined | null): boolean {
  const parsed = readCheckoutAttemptFlag(flag);
  return parsed.ok && parsed.required;
}

/** drv: + sha256. The prefix cannot equal a client UUID v4. userId and a per-claim nonce are inside the hash. */
export async function derivedCheckoutKey(
  userId: string,
  fingerprint: string,
  routeId: string | null,
  generation: string,
  nonce: string,
): Promise<string> {
  const payload = `${userId}|${fingerprint}|${routeId ?? ""}|${generation}|${nonce}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `drv:${hex}`;
}

/** Stable Stripe idempotency key. userId is always in it. The suffix changes only after a cancel. */
export function cartStripeIdempotencyKey(userId: string, attemptId: string, piAttempt: number): string {
  const base = `cart-${userId}-${attemptId}`;
  return piAttempt > 1 ? `${base}-${piAttempt}` : base;
}

/** Attempt stored on the PaymentIntent. A key with no suffix is attempt 1. */
export function checkoutAttemptFromIdempotencyKey(idempotencyKey: string): string {
  const match = /-(\d+)$/.exec(idempotencyKey);
  return match?.[1] ?? "1";
}

/**
 * Pick the PaymentIntent for this attempt from a customer list.
 * Stripe Search lags behind a PaymentIntent that was just created. The list
 * does not. The match is the attempt metadata written at create time.
 */
export function paymentIntentForCheckoutAttempt<T extends {
  metadata?: Record<string, string | null | undefined> | null;
}>(
  listed: readonly T[],
  idempotencyKey: string,
): T | null {
  const attempt = checkoutAttemptFromIdempotencyKey(idempotencyKey);
  return listed.find((intent) => {
    const metadata = intent.metadata ?? {};
    if (metadata.checkout_idempotency_key !== idempotencyKey) return false;
    if (metadata.checkout_pi_attempt && metadata.checkout_pi_attempt !== attempt) return false;
    return true;
  }) ?? null;
}

/** Full canonical cart. Not truncated. The database stores sha256 of this string. */
export function cartCheckoutFingerprint(items: readonly PricedCartLine[]): string {
  return items
    .map((line) => `${line.productId}:${line.qty}:${line.unitPriceCents}`)
    .sort()
    .join("|");
}

const RETRYABLE_CLAIM = new Set([
  "40001", "40P01", "55P03",
  "08000", "08001", "08003", "08004", "08006",
  "57P01", "57P02", "57P03",
  "53300", "53400",
  "PGRST000", "PGRST504",
]);

/** Claim RPC failures are not all invalid keys. */
export function classifyClaimError(code: string | null | undefined): "conflict" | "route_invalid" | "unavailable" | "failed" {
  if (code === "23505") return "conflict";
  if (code === "23503") return "route_invalid";
  if (code && RETRYABLE_CLAIM.has(code)) return "unavailable";
  return "failed";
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
  attemptId: string;
  routeId: string | null;
}

export interface CartCheckoutIo {
  claim(input: {
    userId: string;
    attemptId: string | null;
    routeId: string | null;
    subtotalCents: number;
    fingerprint: string;
    items: PricedCartLine[];
  }): Promise<
    | { outcome: "created" | "existing"; order: CheckoutOrder }
    | { outcome: "conflict" }
    | { outcome: "invalid" }
    | { outcome: "route_invalid" }
    | { outcome: "unavailable"; message: string }
    | { outcome: "failed"; message: string }
  >;
  createPaymentIntent(input: {
    amount: number;
    customerId: string;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }): Promise<CartPaymentIntent>;
  retrievePaymentIntent(id: string): Promise<CartPaymentIntent>;
  /** The PaymentIntent already created for this attempt's idempotency key, if any. */
  findPaymentIntent(idempotencyKey: string): Promise<CartPaymentIntent | null>;
  linkPaymentIntent(orderId: string, paymentIntentId: string): Promise<{ error: string | null }>;
  readCheckout(orderId: string): Promise<CheckoutOrder | null>;
  /**
   * Compare-and-swap. Clears expectedPaymentIntentId only when it is still the
   * PaymentIntent on the order. A null id clears only when the stored attempt
   * equals expectedAttempt. A stale attempt leaves the row alone.
   */
  noteCanceledPaymentIntent(
    orderId: string,
    expectedPaymentIntentId: string,
    expectedAttempt: number,
  ): Promise<CanceledPaymentNote>;
  cancelPaymentIntent(id: string): Promise<{ status: string }>;
  recordError(message: string, context: Record<string, string>): Promise<void>;
}

export type CartCheckoutResult =
  | { ok: true; status: 200; retailOrderId: string; clientSecret: string; amountCents: number; paymentIntentId: string }
  | { ok: false; status: number; code: string; message: string; paymentCancelled?: boolean; retailOrderId?: string };

/** HTTP body for stripe-charge-cart. Matches the client contract in PR #39. */
export function cartCheckoutHttpBody(result: CartCheckoutResult): Record<string, unknown> {
  if (result.ok) {
    return {
      ok: true,
      retailOrderId: result.retailOrderId,
      clientSecret: result.clientSecret,
      amountCents: result.amountCents,
    };
  }
  if (result.code === "already_paid") {
    return { code: "already_paid", retailOrderId: result.retailOrderId };
  }
  if (result.code === "checkout_conflict") {
    return { code: "checkout_conflict" };
  }
  return {
    ok: false,
    code: result.code,
    message: result.message,
    ...(result.paymentCancelled !== undefined ? { paymentCancelled: result.paymentCancelled } : {}),
  };
}

export async function runCartCheckout(
  input: {
    userId: string;
    attemptId: string | null;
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
    return { ok: false, status: 400, code: "checkout_invalid", message: "This checkout could not be started." };
  }
  if (claim.outcome === "route_invalid") {
    return { ok: false, status: 400, code: "route_invalid", message: "That route is not available." };
  }
  if (claim.outcome === "unavailable") {
    await io.recordError(claim.message, { user_id: input.userId, claim: "unavailable" });
    return { ok: false, status: 503, code: "checkout_unavailable", message: "Checkout is temporarily unavailable. Retry this checkout." };
  }
  if (claim.outcome === "failed") {
    await io.recordError(claim.message, { user_id: input.userId, claim: "failed" });
    return { ok: false, status: 500, code: "checkout_failed", message: "Could not start the checkout. Retry." };
  }
  if (claim.outcome === "conflict") {
    return {
      ok: false,
      status: 409,
      code: "checkout_conflict",
      message: "That checkout id was already used for a different cart. Start a new checkout.",
    };
  }
  if (claim.order.status === "paid" || claim.order.status === "out_for_delivery" || claim.order.status === "delivered") {
    return { ok: false, status: 409, code: "already_paid", message: "This checkout is already paid.", retailOrderId: claim.order.id };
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
  input: { userId: string; attemptId: string | null; customerId: string },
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
  if (intent.status === "succeeded") {
    return { ok: false, status: 409, code: "already_paid", message: "This checkout is already paid.", retailOrderId: order.id };
  }
  if (intent.status === "canceled" || !intent.clientSecret) {
    const cleared = await clearCanceled(order, intent, io);
    if (!("cleared" in cleared)) return cleared;
    const fresh = await io.readCheckout(order.id);
    if (!fresh) {
      return { ok: false, status: 500, code: "checkout_restart", message: "Retry this checkout." };
    }
    if (fresh.paymentIntentId) return resumeStored(fresh, io);
    if (fresh.piAttempt > CHECKOUT_PI_ATTEMPT_CAP) return terminalRestart();
    return createAndLink(input, fresh, io);
  }
  if (intent.amount !== order.subtotalCents) {
    await log(io, "stored PaymentIntent amount does not match the order", order.id, intent.id);
    return { ok: false, status: 500, code: "amount_mismatch", message: "This checkout could not be resumed." };
  }
  return ok(order, intent);
}

function terminalRestart(): CartCheckoutResult {
  return {
    ok: false,
    status: 409,
    code: "checkout_restart",
    message: "This checkout was canceled. Start a new checkout.",
  };
}

/** A PaymentIntent created for this attempt and never linked must not stay payable. */
async function retireUnlinkedAttempt(
  order: CheckoutOrder,
  io: CartCheckoutIo,
  idempotencyKey: string,
): Promise<CartCheckoutResult | null> {
  let orphan: CartPaymentIntent | null;
  try {
    orphan = await io.findPaymentIntent(idempotencyKey);
  } catch (error) {
    await log(io, error, order.id, null);
    return null;
  }
  if (!orphan) return null;
  if (orphan.status === "succeeded") {
    let linked: { error: string | null };
    try {
      linked = await io.linkPaymentIntent(order.id, orphan.id);
    } catch (error) {
      await log(io, error, order.id, orphan.id);
      return { ok: false, status: 500, code: "payment_link_failed", message: "Could not save the payment. Retry this checkout." };
    }
    if (linked.error) {
      await log(io, linked.error, order.id, orphan.id);
      return { ok: false, status: 500, code: "payment_link_failed", message: "Could not save the payment. Retry this checkout." };
    }
    return {
      ok: false,
      status: 409,
      code: "already_paid",
      message: "This checkout is already paid.",
      retailOrderId: order.id,
    };
  }
  if (orphan.status === "processing") {
    return { ok: false, status: 500, code: "checkout_restart", message: "Retry this checkout." };
  }
  // A payable orphan is linked by the create below. It is canceled in
  // clearCanceled, before the attempt rolls, when that link does not stick.
  return null;
}

async function createAndLink(
  input: { userId: string; attemptId: string | null; customerId: string },
  order: CheckoutOrder,
  io: CartCheckoutIo,
  rolls = 0,
): Promise<CartCheckoutResult> {
  const idempotencyKey = cartStripeIdempotencyKey(input.userId, order.attemptId, order.piAttempt);
  if (!order.paymentIntentId) {
    const retired = await retireUnlinkedAttempt(order, io, idempotencyKey);
    if (retired) return retired;
  }
  let created: CartPaymentIntent;
  try {
    created = await io.createPaymentIntent({
      amount: order.subtotalCents,
      customerId: input.customerId,
      idempotencyKey,
        metadata: {
        kind: "cart",
        user_id: input.userId,
        retail_order_id: order.id,
        amount_cents: String(order.subtotalCents),
        checkout_pi_attempt: String(order.piAttempt),
        checkout_idempotency_key: idempotencyKey,
      },
    });
  } catch (error) {
    await log(io, error, order.id, null);
    return { ok: false, status: 500, code: "payment_create_failed", message: "Could not start the payment. Retry this checkout." };
  }
  // Stripe replays the original create body for the same idempotency key.
  // Read the PaymentIntent again before linking or returning it.
  let intent: CartPaymentIntent;
  try {
    intent = await io.retrievePaymentIntent(created.id);
  } catch (error) {
    await log(io, error, order.id, created.id);
    return { ok: false, status: 500, code: "payment_retrieve_failed", message: "Could not load the payment. Retry this checkout." };
  }
  if (intent.status === "succeeded") {
    return { ok: false, status: 409, code: "already_paid", message: "This checkout is already paid.", retailOrderId: order.id };
  }
  if (intent.status === "canceled" || !intent.clientSecret) {
    if (rolls >= 1) {
      return {
        ok: false,
        status: 500,
        code: "checkout_restart",
        paymentCancelled: true,
        message: "The payment was canceled before it could be saved. Retry this checkout.",
      };
    }
    const previousAttempt = order.piAttempt;
    const cleared = await clearCanceled(order, intent, io);
    if (!("cleared" in cleared)) return cleared;
    const fresh = await io.readCheckout(order.id);
    if (!fresh || fresh.piAttempt <= previousAttempt || fresh.piAttempt > CHECKOUT_PI_ATTEMPT_CAP) {
      if (fresh && fresh.piAttempt > CHECKOUT_PI_ATTEMPT_CAP) return terminalRestart();
      return {
        ok: false,
        status: 500,
        code: "checkout_restart",
        paymentCancelled: true,
        message: "The payment was canceled before it could be saved. Retry this checkout.",
      };
    }
    if (fresh.paymentIntentId) return resumeStored(fresh, io);
    return createAndLink(input, fresh, io, rolls + 1);
  }
  let linked: { error: string | null };
  try {
    linked = await io.linkPaymentIntent(order.id, intent.id);
  } catch (error) {
    await log(io, error, order.id, intent.id);
    return { ok: false, status: 500, code: "payment_link_failed", message: "Could not save the payment. Retry this checkout." };
  }
  if (!linked.error) return ok(order, intent);
  const stored = await io.readCheckout(order.id);
  if (stored?.paymentIntentId === intent.id) return ok(order, intent);
  const previousAttempt = order.piAttempt;
  const cleared = await clearCanceled(order, intent, io);
  if (!("cleared" in cleared)) return cleared;
  const fresh = await io.readCheckout(order.id);
  if (!fresh || fresh.piAttempt <= previousAttempt || fresh.piAttempt > CHECKOUT_PI_ATTEMPT_CAP || rolls >= 1) {
    if (fresh && fresh.piAttempt > CHECKOUT_PI_ATTEMPT_CAP) return terminalRestart();
    return {
      ok: false,
      status: 500,
      code: "checkout_restart",
      paymentCancelled: true,
      message: "The payment was canceled before it could be saved. Retry this checkout.",
    };
  }
  if (fresh.paymentIntentId) return resumeStored(fresh, io);
  return createAndLink(input, fresh, io, rolls + 1);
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
  let noted: CanceledPaymentNote;
  try {
    noted = await io.noteCanceledPaymentIntent(order.id, intent.id, order.piAttempt);
  } catch (error) {
    await log(io, error, order.id, intent.id);
    return cancelNotRecorded();
  }
  if (!noted.recorded) {
    await log(io, "canceled payment was not cleared from the order", order.id, intent.id);
    return cancelNotRecorded();
  }
  if (!noted.cleared) return resumeAfterLostClear(order, noted, io);
  if (noted.piAttempt > CHECKOUT_PI_ATTEMPT_CAP) return terminalRestart();
  return { cleared: true };
}

/** The compare-and-swap lost. Resume the PaymentIntent that is stored now. Do not create one. */
async function resumeAfterLostClear(
  order: CheckoutOrder,
  noted: Extract<CanceledPaymentNote, { recorded: true; cleared: false }>,
  io: CartCheckoutIo,
): Promise<CartCheckoutResult> {
  if (!noted.paymentIntentId) {
    if (noted.terminal || noted.piAttempt >= CHECKOUT_PI_ATTEMPT_CAP) return terminalRestart();
    return {
      ok: false,
      status: 500,
      code: "checkout_restart",
      paymentCancelled: true,
      message: "Retry this checkout.",
    };
  }
  return resumeStored({ ...order, piAttempt: noted.piAttempt, paymentIntentId: noted.paymentIntentId }, io);
}

async function resumeStored(order: CheckoutOrder, io: CartCheckoutIo): Promise<CartCheckoutResult> {
  if (!order.paymentIntentId) {
    return { ok: false, status: 500, code: "checkout_restart", message: "Retry this checkout." };
  }
  let stored: CartPaymentIntent;
  try {
    stored = await io.retrievePaymentIntent(order.paymentIntentId);
  } catch (error) {
    await log(io, error, order.id, order.paymentIntentId);
    return { ok: false, status: 500, code: "payment_retrieve_failed", message: "Could not load the payment. Retry this checkout." };
  }
  if (stored.status === "succeeded") {
    return { ok: false, status: 409, code: "already_paid", message: "This checkout is already paid.", retailOrderId: order.id };
  }
  if (stored.status === "canceled" || !stored.clientSecret) {
    if (order.piAttempt >= CHECKOUT_PI_ATTEMPT_CAP) return terminalRestart();
    return {
      ok: false,
      status: 500,
      code: "checkout_restart",
      paymentCancelled: true,
      message: "Retry this checkout.",
    };
  }
  if (stored.amount !== order.subtotalCents) {
    await log(io, "stored PaymentIntent amount does not match the order", order.id, stored.id);
    return { ok: false, status: 500, code: "amount_mismatch", message: "This checkout could not be resumed." };
  }
  return ok(order, stored);
}

function cancelNotRecorded(): CartCheckoutResult {
  return {
    ok: false,
    status: 500,
    code: "cancel_not_recorded",
    paymentCancelled: true,
    message: "The payment was canceled and could not be cleared. Retry this checkout.",
  };
}

function ok(order: CheckoutOrder, intent: CartPaymentIntent): CartCheckoutResult {
  if (intent.status === "canceled" || intent.status === "succeeded" || !intent.clientSecret) {
    return {
      ok: false,
      status: intent.status === "succeeded" ? 409 : 500,
      code: intent.status === "succeeded" ? "already_paid" : "checkout_restart",
      retailOrderId: order.id,
      message: intent.status === "succeeded"
        ? "This checkout is already paid."
        : "The payment was canceled before it could be saved. Retry this checkout.",
    };
  }
  return {
    ok: true,
    status: 200,
    retailOrderId: order.id,
    clientSecret: intent.clientSecret,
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
