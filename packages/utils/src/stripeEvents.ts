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

export type StripeClaimOutcome = "claimed" | "duplicate" | "inflight";

export interface StripeClaim {
  outcome: StripeClaimOutcome;
  /** Set only when outcome is claimed. Complete and release must present it. */
  lease: string | null;
}

export interface StripeEventGate {
  claim(eventId: string, eventType: string): Promise<StripeClaim>;
  /** Mark the lease processed. False means this caller no longer owns it. */
  complete(eventId: string, lease: string): Promise<boolean>;
  /** Drop the lease so a later delivery can claim the same event id. */
  release(eventId: string, lease: string): Promise<void>;
}

export interface HandlerResult {
  ok: boolean;
  /** Ask Stripe to retry. The lease is released and the event is not processed. */
  retry?: boolean;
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
  handle: () => Promise<HandlerResult>,
): Promise<IdempotentDelivery> {
  try {
    return await deliverStripeEvent(eventId, eventType, gate, handle);
  } catch (error) {
    console.error("stripe webhook failed", eventId, error instanceof Error ? error.message : error);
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
 */
export async function deliverStripeEvent(
  eventId: string,
  eventType: string,
  gate: StripeEventGate,
  handle: () => Promise<HandlerResult>,
): Promise<IdempotentDelivery> {
  const claim = await gate.claim(eventId, eventType);
  if (claim.outcome === "duplicate") {
    return { httpStatus: 200, applied: false, duplicate: true };
  }
  if (claim.outcome !== "claimed" || !claim.lease) {
    return { httpStatus: 500, applied: false, duplicate: false };
  }

  try {
    const result = await handle();
    if (!result.ok && result.retry) {
      await gate.release(eventId, claim.lease);
      return { httpStatus: 500, applied: false, duplicate: false };
    }
    const settled = await gate.complete(eventId, claim.lease);
    if (!settled) {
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
