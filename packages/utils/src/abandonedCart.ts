/** What the abandoned-cart sweeper may do with one PaymentIntent. */
export type SweepAction = "too_new" | "leave_succeeded" | "already_canceled" | "cancel" | "unknown";

/** Do not cancel a PaymentIntent younger than this. The clock is the PaymentIntent's created time. */
export const SWEEP_MARGIN_SECONDS = 60 * 60;

/** A requires_action PaymentIntent waits at least this long, matching the laundry 3DS window. */
export const SWEEP_REQUIRES_ACTION_SECONDS = 6 * 60 * 60;

/** Orders handled in one pg_net request. Never-tried rows are listed first. */
export const SWEEP_BATCH_LIMIT = 24;

/** Stripe retrieve/cancel calls in flight at once. */
export const SWEEP_STRIPE_CONCURRENCY = 6;

/** pg_net timeout for the sweep POST. A full batch must finish inside this. */
export const SWEEP_HTTP_TIMEOUT_MS = 30_000;

/** resource_missing misses before the order is canceled. Matches abandon_unknown_sweep_order. */
export const UNKNOWN_SWEEP_GIVE_UP_ATTEMPTS = 6;

/** The miss streak must cover at least this long. Matches abandon_unknown_sweep_order. */
export const UNKNOWN_SWEEP_GIVE_UP_SECONDS = 2 * 60 * 60;

/** Above the 330ms QA measured for one order, so the budget test has headroom. */
export const SWEEP_MEASURED_ORDER_MS = 400;

export function requiresActionWindowSeconds(configured?: number | null): number {
  if (configured == null || !Number.isFinite(configured) || configured <= 0) return SWEEP_REQUIRES_ACTION_SECONDS;
  return Math.max(SWEEP_REQUIRES_ACTION_SECONDS, Math.floor(configured));
}

export function paymentIntentIsOldEnough(createdUnix: number, nowUnix: number): boolean {
  return nowUnix - createdUnix >= SWEEP_MARGIN_SECONDS;
}

/**
 * A succeeded PaymentIntent is a normal pay-between outcome, not an error.
 * requires_action waits at least six hours. Any other status uses the 60-minute margin.
 */
export function sweepPaymentIntent(
  status: string,
  createdUnix: number,
  nowUnix: number,
  requiresActionSeconds?: number | null,
): SweepAction {
  const window = status === "requires_action"
    ? requiresActionWindowSeconds(requiresActionSeconds)
    : SWEEP_MARGIN_SECONDS;
  if (nowUnix - createdUnix < window) return "too_new";
  if (status === "succeeded") return "leave_succeeded";
  if (status === "canceled") return "already_canceled";
  return "cancel";
}

/**
 * Skip every give-up in this pass when the account probe failed, or when more
 * than half of at least two retrieves came back resource_missing. One genuine
 * unknown PaymentIntent still gives up.
 */
/**
 * A key that can read the balance passes. Set STRIPE_ACCOUNT_ID to reject a key
 * from a different Stripe account. An empty expected id does not reject.
 */
export function accountProbeMatches(accountId: string | null, expectedAccountId: string | null | undefined): boolean {
  const expected = (expectedAccountId ?? "").trim();
  if (!expected) return true;
  return accountId === expected;
}

export function sweepGiveUpsAllowed(input: {
  retrieves: number;
  misses: number;
  probeOk: boolean;
}): boolean {
  if (!input.probeOk) return false;
  if (input.retrieves >= 2 && input.misses * 2 > input.retrieves) return false;
  return true;
}

/** Cancel only after six resource_missing misses and a streak that already covers two hours. */
export function unknownSweepShouldCancel(attempts: number, sinceUnix: number, nowUnix: number): boolean {
  return attempts >= UNKNOWN_SWEEP_GIVE_UP_ATTEMPTS
    && nowUnix - sinceUnix >= UNKNOWN_SWEEP_GIVE_UP_SECONDS;
}

export function isUnknownPaymentIntent(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /resource_missing/i.test(text) || /no such payment_intent/i.test(text);
}

/** Cancel threw because the PaymentIntent succeeded between retrieve and cancel. */
export function isSucceededDuringCancel(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /succeeded/i.test(text) && /cancel/i.test(text);
}

/** How long one pass takes when each order costs perOrderMs and calls run with a concurrency limit. */
export function sweepPassBudgetMs(
  batch = SWEEP_BATCH_LIMIT,
  concurrency = SWEEP_STRIPE_CONCURRENCY,
  perOrderMs = SWEEP_MEASURED_ORDER_MS,
): number {
  return Math.ceil(batch / concurrency) * perOrderMs;
}

export async function mapWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (limit < 1) throw new Error("sweep concurrency must be at least 1");
  let next = 0;
  const lanes = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: lanes }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) throw new Error("sweep worker missed an order");
      await worker(item);
    }
  }));
}
