/**
 * A succeeded charge or setup we will not settle.
 * The webhook writes one private.backend_errors row per Stripe event id.
 * The event then becomes status mismatch, not processed. If the write did
 * not happen, the caller retries and the event is not acknowledged.
 */

import { redactSensitiveText } from "./redact.ts";

export type ChargeRejectKind = "bags" | "tip" | "cart" | "setup" | "unknown";

export interface ChargeRejectInput {
  stripeEventId: string;
  eventType: string;
  paymentIntentId: string | null;
  orderId: string | null;
  orderKind: string;
  reason: string;
  expectedAmountCents: number | null;
  chargeAmountCents: number | null;
  amountReceivedCents: number | null;
  currency: string | null;
  stripeCustomerId: string | null;
  /** Processing lease held by this delivery. A stale lease does not reopen the row. */
  lease: string;
}

export interface ChargeRejectArgs {
  p_event_id: string;
  p_event_type: string;
  p_intent_id: string | null;
  p_order_id: string | null;
  p_kind: ChargeRejectKind;
  p_reason: string;
  p_expected_amount_cents: number | null;
  p_amount_cents: number | null;
  p_amount_received_cents: number | null;
  p_currency: string | null;
  p_stripe_customer_id: string | null;
  p_lease: string;
}

const KINDS = new Set<ChargeRejectKind>(["bags", "tip", "cart", "setup", "unknown"]);

function clip(value: string, max: number): string {
  return value.trim().slice(0, max);
}

function clipOrNull(value: string | null, max: number): string | null {
  if (value == null) return null;
  const clipped = clip(value, max);
  return clipped.length > 0 ? clipped : null;
}

/** Integer cents only. Anything else is stored as null so a bad payload cannot throw the logger. */
function cents(value: number | null): number | null {
  if (value == null || !Number.isInteger(value)) return null;
  if (value > 2147483647 || value < -2147483648) return null;
  return value;
}

function currency(value: string | null): string | null {
  if (value == null) return null;
  const clipped = clip(value, 8).toLowerCase();
  return clipped.length > 0 ? clipped : null;
}

/**
 * Arguments for public.record_stripe_mismatch.
 * The object has no card field, no client secret, and no free-form context.
 */
export function chargeRejectArgs(input: ChargeRejectInput): ChargeRejectArgs {
  const kind = KINDS.has(input.orderKind as ChargeRejectKind) ? (input.orderKind as ChargeRejectKind) : "unknown";
  const reason = redactSensitiveText(input.reason.trim() || "Charge rejected");
  return {
    p_event_id: clip(input.stripeEventId, 255),
    p_event_type: clip(input.eventType || "payment_intent.succeeded", 120),
    p_intent_id: clipOrNull(input.paymentIntentId, 255),
    p_order_id: clipOrNull(input.orderId, 80),
    p_kind: kind,
    p_reason: reason.length > 0 ? reason : "Charge rejected",
    p_expected_amount_cents: cents(input.expectedAmountCents),
    p_amount_cents: cents(input.chargeAmountCents),
    p_amount_received_cents: cents(input.amountReceivedCents),
    p_currency: currency(input.currency),
    p_stripe_customer_id: clipOrNull(input.stripeCustomerId, 255),
    p_lease: input.lease,
  };
}

/** True only when the database committed the reject row (including a replay of the same event). */
export function chargeRejectWasRecorded(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  return (data as { recorded?: unknown }).recorded === true;
}

/**
 * A recorded reject may be acknowledged. A failed write must be retried
 * and must not mark the Stripe event processed.
 */
/** settle_bag_charge returned missing. That succeeded charge is a mismatch, not a 500. */
export function bagSettleNeedsMismatch(settled: {
  applied?: unknown;
  already_settled?: unknown;
  reason?: unknown;
}): boolean {
  return settled.already_settled !== true && settled.applied !== true && settled.reason === "missing";
}

/**
 * A bag charge that is already settled still gets the counted-charge push.
 * Stripe redelivers after a failed enqueue, and the dedupe key makes the
 * second enqueue safe. A mismatch does not send that push.
 */
export function bagAckEnqueuesCountedPush(input: {
  kind: string;
  action?: string;
  alreadySettled?: boolean;
}): boolean {
  if (input.kind !== "bags") return false;
  return input.action === "settle" || input.action === "already_settled" || input.alreadySettled === true;
}

/** A committed row may be acknowledged as mismatch. A failed write must be retried and must not be processed. */
export function acknowledgeChargeReject(recorded: boolean): { ok: false; retry?: true; outcome?: "mismatch" } {
  if (!recorded) return { ok: false, retry: true };
  return { ok: false, outcome: "mismatch" };
}
