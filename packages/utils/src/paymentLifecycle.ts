/**
 * Hold, capture, and refund guardrails. Used by Edge Functions and unit tests.
 * No Deno or Node imports.
 */

export const CARE_WINDOW_HOURS = 48;
export const DAMAGE_CAP_CENTS = 10_000;

export function paymentLifecycleEnabled(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return (value as { enabled?: unknown }).enabled === true;
}

/** A capture may take the hold or less. It may not take more, zero, or a fraction. */
export function captureWithinHold(holdCents: number, captureCents: number): boolean {
  return Number.isInteger(holdCents)
    && Number.isInteger(captureCents)
    && holdCents > 0
    && captureCents > 0
    && captureCents <= holdCents;
}

export function captureKind(holdCents: number, captureCents: number): "capture" | "partial_capture" | null {
  if (!captureWithinHold(holdCents, captureCents)) return null;
  return captureCents < holdCents ? "partial_capture" : "capture";
}

/** Free rewash and full refund stay open for 48 hours after the order comes home. */
export function careWindowOpen(homeAtMs: number, nowMs: number): boolean {
  if (!Number.isFinite(homeAtMs) || !Number.isFinite(nowMs)) return false;
  return nowMs < homeAtMs + CARE_WINDOW_HOURS * 60 * 60 * 1000;
}

/** Lost or damaged coverage is $100 per order, counting what is already paid or on its way. */
export function damageWithinCap(alreadyPaidCents: number, nextCents: number): boolean {
  return Number.isInteger(alreadyPaidCents)
    && Number.isInteger(nextCents)
    && alreadyPaidCents >= 0
    && nextCents > 0
    && alreadyPaidCents + nextCents <= DAMAGE_CAP_CENTS;
}

export const REFUND_WEBHOOK_EVENTS = [
  "charge.refunded",
  "refund.updated",
  "refund.failed",
  "charge.refund.updated",
] as const;

export function isRefundWebhookEvent(eventType: string): boolean {
  return (REFUND_WEBHOOK_EVENTS as readonly string[]).includes(eventType);
}
