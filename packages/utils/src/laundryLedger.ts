import { laundryChargeIdempotencyKey } from "./idempotency.ts";

/**
 * Laundry payment ledger decisions. The database enforces the same transitions
 * (processing → succeeded | failed | canceled). Edge functions ask this module
 * what to do, then call transition_laundry_payment.
 *
 * A processing row with no PaymentIntent is retryable: the same payment id keeps
 * the same Stripe idempotency key, so a retry cannot create a second charge.
 * A terminal row is the only state that allows a later claim to insert again.
 */

export const LAUNDRY_STRIPE_TIMEOUT_MS = 10_000;

export type LedgerStatus = "processing" | "succeeded" | "failed" | "canceled";

export interface ExitDecision {
  status: LedgerStatus;
  /** Cancel the PaymentIntent before leaving it, so a later claim cannot capture it. */
  cancelIntent: boolean;
  /** The caller must return an error payload. A processing charge is not an error. */
  reportError: boolean;
  reason: string;
}

export function laundryConfirmIdempotencyKey(input: { orderId: string; paymentId: string }): string {
  return `laundry-confirm-${input.orderId}-${input.paymentId}`;
}

export function laundryCancelIdempotencyKey(intentId: string): string {
  return `laundry-cancel-${intentId}`;
}

/** A failed bank step. This is a decline, not a 3DS hold. */
export const LAUNDRY_AUTHENTICATION_FAILURE = "payment_intent_authentication_failure";

export function isLaundryAuthenticationFailure(input: {
  status?: string | null;
  errorCode?: string | null;
}): boolean {
  return input.status === "requires_payment_method"
    && input.errorCode === LAUNDRY_AUTHENTICATION_FAILURE;
}

/**
 * What to do with the payment row this request claimed.
 * createUncertain means Stripe may have created the PaymentIntent but we never
 * received its id. The row stays processing so the same idempotency key is reused.
 */
export function decideClaimedExit(input: {
  intentId: string | null;
  intentStatus: string | null;
  createUncertain?: boolean;
  /** Stripe error.code or last_payment_error.code. Checked before a retrieved requires_payment_method status. */
  errorCode?: string | null;
  /** When false, authentication_required is a decline: cancel the PaymentIntent and leave payment_needed. */
  holdsEnabled?: boolean;
}): ExitDecision {
  if (input.createUncertain && !input.intentId) {
    return {
      status: "processing",
      cancelIntent: false,
      reportError: true,
      reason: "create_outcome_unknown",
    };
  }
  if (!input.intentId) {
    return {
      status: "canceled",
      cancelIntent: false,
      reportError: true,
      reason: "closed_before_intent",
    };
  }
  const status = input.intentStatus;
  if (status === "succeeded") {
    return { status: "succeeded", cancelIntent: false, reportError: false, reason: "intent_succeeded" };
  }
  if (status === "processing") {
    return { status: "processing", cancelIntent: false, reportError: false, reason: "intent_processing" };
  }
  // The customer failed the bank step. Same as a card decline: cancel if the
  // PaymentIntent is still open, and leave a retryable payment_needed order.
  if (isLaundryAuthenticationFailure({ status, errorCode: input.errorCode })) {
    return {
      status: "failed",
      cancelIntent: true,
      reportError: true,
      reason: LAUNDRY_AUTHENTICATION_FAILURE,
    };
  }
  // pm_card_authenticationRequired retrieves as requires_payment_method. The error code is the signal.
  if (input.holdsEnabled === true && (input.errorCode === "authentication_required" || status === "requires_action")) {
    return {
      status: "processing",
      cancelIntent: false,
      reportError: true,
      reason: "authentication_required",
    };
  }
  if (status === "canceled") {
    return { status: "canceled", cancelIntent: false, reportError: true, reason: "intent_canceled" };
  }
  // Confirm and retrieve both failed. The PaymentIntent may already be
  // succeeded. Keep this payment id, and therefore its idempotency key.
  if (!status) {
    return {
      status: "processing",
      cancelIntent: false,
      reportError: true,
      reason: "intent_status_unreadable",
    };
  }
  return {
    status: "failed",
    cancelIntent: true,
    reportError: true,
    reason: status,
  };
}

export type InFlightResolution =
  | { action: "busy" }
  | { action: "pending"; paymentIntentId: string }
  | { action: "already_paid"; paymentIntentId: string }
  | { action: "released" }
  | { action: "needs_authentication"; paymentIntentId: string };

export interface InFlightDeps {
  paymentId: string | null;
  paymentIntentId: string | null;
  loadIntent: (id: string) => Promise<{ status: string } | null>;
  cancelIntent: (id: string) => Promise<"canceled" | "succeeded" | "processing" | "open">;
  transition: (paymentId: string, status: LedgerStatus, reason: string) => Promise<unknown>;
  /** A requires_action intent is a 3DS hold. Leave it in place. */
  holdsEnabled?: boolean;
}

/**
 * An in-flight row belongs to one charge. Another caller must not create a
 * PaymentIntent. A dead open intent is canceled and the row is finished so a
 * single later claim can start one new charge.
 */
export async function resolveInFlightClaim(deps: InFlightDeps): Promise<InFlightResolution> {
  if (!deps.paymentId || !deps.paymentIntentId) return { action: "busy" };
  const current = await deps.loadIntent(deps.paymentIntentId);
  if (!current) return { action: "busy" };
  if (current.status === "succeeded") {
    await deps.transition(deps.paymentId, "succeeded", "intent_succeeded");
    return { action: "already_paid", paymentIntentId: deps.paymentIntentId };
  }
  if (current.status === "processing") {
    return { action: "pending", paymentIntentId: deps.paymentIntentId };
  }
  if (deps.holdsEnabled === true && current.status === "requires_action") {
    return { action: "needs_authentication", paymentIntentId: deps.paymentIntentId };
  }
  const canceled = await deps.cancelIntent(deps.paymentIntentId);
  if (canceled === "succeeded") {
    await deps.transition(deps.paymentId, "succeeded", "intent_succeeded");
    return { action: "already_paid", paymentIntentId: deps.paymentIntentId };
  }
  if (canceled === "processing") {
    return { action: "pending", paymentIntentId: deps.paymentIntentId };
  }
  if (canceled !== "canceled") return { action: "busy" };
  await deps.transition(deps.paymentId, "canceled", "superseded_open_intent");
  return { action: "released" };
}

export interface ClaimResult {
  action: "claimed" | "in_flight" | "already_paid" | "missing";
  paymentId: string | null;
}

/**
 * Creates a PaymentIntent only for the claim that won the row lock.
 * Retries of the same payment id reuse laundryChargeIdempotencyKey, so Stripe
 * returns the original intent instead of a second charge.
 */
export async function createIntentForClaim(input: {
  claim: ClaimResult;
  orderId: string;
  create: (idempotencyKey: string) => Promise<{ id: string }>;
}): Promise<{ created: boolean; idempotencyKey: string | null; id: string | null }> {
  if (input.claim.action !== "claimed" || !input.claim.paymentId) {
    return { created: false, idempotencyKey: null, id: null };
  }
  const idempotencyKey = laundryChargeIdempotencyKey({
    orderId: input.orderId,
    paymentId: input.claim.paymentId,
  });
  const created = await input.create(idempotencyKey);
  return { created: true, idempotencyKey, id: created.id };
}
