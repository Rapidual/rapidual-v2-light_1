/**
 * Stripe webhook delivery gate.
 *
 * The database claims an event id with a processing lease before side effects.
 * The processed row is written only after the handler succeeds. A retryable
 * failure releases the lease so Stripe can deliver the same event id again.
 * Two overlapping deliveries cannot both hold the lease.
 *
 * This module has no Deno or Node imports so the edge function and Vitest
 * can both load it.
 */

import { redactSensitiveText } from "./redact.ts";

export type StripeClaimOutcome = "claimed" | "duplicate" | "inflight";

export interface StripeClaim {
  outcome: StripeClaimOutcome;
  /** Set only when outcome is claimed. Complete and release must present it. */
  lease: string | null;
}

/**
 * settled: money is on the order. The event becomes processed.
 * mismatch: the mismatch row is committed. The event becomes mismatch, not processed.
 * ignored: not a charge we settle. The event becomes processed.
 */
export type StripeEventOutcome = "settled" | "mismatch" | "ignored";

export interface StripeEventGate {
  claim(eventId: string, eventType: string): Promise<StripeClaim>;
  /**
   * Mark the lease processed. False means this caller no longer owns it,
   * or a rejected charge has no committed mismatch row.
   * `outcome` is optional so an older gate still compiles. The webhook passes it.
   */
  complete(eventId: string, lease: string, outcome?: StripeEventOutcome): Promise<boolean>;
  /** Drop the lease so a later delivery can claim the same event id. */
  release(eventId: string, lease: string): Promise<void>;
}

export interface HandlerResult {
  ok: boolean;
  /** Ask Stripe to retry. The lease is released and the event is not processed. */
  retry?: boolean;
  /**
   * Omitted on success means settled. Omitted on failure means ignored.
   * payment_intent.succeeded and setup_intent.succeeded may be acknowledged
   * only as settled or mismatch. A mismatch is not status processed.
   */
  outcome?: StripeEventOutcome;
}

export interface IdempotentDelivery {
  httpStatus: 200 | 500;
  applied: boolean;
  duplicate: boolean;
}

export interface QueryResult<T> {
  data: T | null;
  error: { message: string } | null;
}

/** A lookup failed. The webhook releases the claim and returns 500. */
export class RetryableQueryError extends Error {
  readonly retry = true;
  constructor(message: string) {
    super(message);
    this.name = "RetryableQueryError";
  }
}

/** Null data with no error is a missing row. An error must be retried, not treated as missing. */
export function queryData<T>(result: QueryResult<T>): T | null {
  if (result.error) throw new RetryableQueryError(result.error.message);
  return result.data;
}

/**
 * True when the event's livemode matches the secret key.
 * sk_test_ handles test events. sk_live_ handles live events. Anything else does not process.
 */
export function livemodeMatchesKey(livemode: boolean, secretKey: string): boolean {
  if (secretKey.startsWith("sk_live")) return livemode === true;
  if (secretKey.startsWith("sk_test")) return livemode === false;
  return false;
}

/** Map a thrown handler (including a database read error) to HTTP 500 after the lease is released. */
export async function webhookDelivery(
  eventId: string,
  eventType: string,
  gate: StripeEventGate,
  handle: (lease: string) => Promise<HandlerResult>,
): Promise<IdempotentDelivery> {
  try {
    return await deliverStripeEvent(eventId, eventType, gate, handle);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("stripe webhook failed", eventId, redactSensitiveText(detail));
    return { httpStatus: 500, applied: false, duplicate: false };
  }
}

export function parseStripeClaim(value: unknown): StripeClaim {
  if (!value || typeof value !== "object") {
    throw new Error("Unexpected stripe event claim");
  }
  const row = value as { outcome?: unknown; lease?: unknown };
  const outcome = row.outcome;
  if (outcome !== "claimed" && outcome !== "duplicate" && outcome !== "inflight") {
    throw new Error("Unexpected stripe event claim");
  }
  const lease = typeof row.lease === "string" && row.lease.length > 0 ? row.lease : null;
  if (outcome === "claimed" && !lease) {
    throw new Error("Stripe event claim is missing its lease");
  }
  return { outcome, lease };
}

/**
 * Run `handle` once per event id.
 * Duplicate (already processed) deliveries return 200 and do not call `handle`.
 * A lease still held by another worker returns 500 so Stripe retries later.
 * `handle` throwing, or returning `{ ok: false, retry: true }`, releases the lease.
 * A succeeded charge that is neither settled nor a recorded mismatch releases
 * the lease. A wallet setup acknowledged as ignored is processed.
 */
export async function deliverStripeEvent(
  eventId: string,
  eventType: string,
  gate: StripeEventGate,
  handle: (lease: string) => Promise<HandlerResult>,
): Promise<IdempotentDelivery> {
  const claim = await gate.claim(eventId, eventType);
  if (claim.outcome === "duplicate") {
    return { httpStatus: 200, applied: false, duplicate: true };
  }
  if (claim.outcome !== "claimed" || !claim.lease) {
    return { httpStatus: 500, applied: false, duplicate: false };
  }

  try {
    const result = await handle(claim.lease);
    if (!result.ok && result.retry) {
      await gate.release(eventId, claim.lease);
      return { httpStatus: 500, applied: false, duplicate: false };
    }
    const outcome: StripeEventOutcome = result.outcome ?? (result.ok ? "settled" : "ignored");
    // A charge is processed only when it settled or the mismatch row is committed.
    // A wallet SetupIntent is not a charge. ok + ignored marks that event processed.
    const walletIgnored = eventType === "setup_intent.succeeded" && result.ok && outcome === "ignored";
    if (
      (eventType === "payment_intent.succeeded" || eventType === "setup_intent.succeeded") &&
      outcome !== "settled" &&
      outcome !== "mismatch" &&
      !walletIgnored
    ) {
      await gate.release(eventId, claim.lease);
      return { httpStatus: 500, applied: false, duplicate: false };
    }
    const settled = await gate.complete(eventId, claim.lease, outcome);
    if (!settled) {
      try {
        await gate.release(eventId, claim.lease);
      } catch {
        // The processing lease expires, so a later Stripe retry can claim it.
      }
      return { httpStatus: 500, applied: false, duplicate: false };
    }
    return { httpStatus: 200, applied: result.ok, duplicate: false };
  } catch (error) {
    try {
      await gate.release(eventId, claim.lease);
    } catch {
      // The processing lease expires, so a later Stripe retry can claim it.
    }
    throw error;
  }
}
