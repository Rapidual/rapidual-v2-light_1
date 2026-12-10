/** What the abandoned-cart sweeper may do with one PaymentIntent. */
export type SweepAction = "too_new" | "leave_succeeded" | "already_canceled" | "cancel" | "unknown";

/** Do not cancel a PaymentIntent younger than this. The clock is the PaymentIntent's created time. */
export const SWEEP_MARGIN_SECONDS = 30 * 60;

export function paymentIntentIsOldEnough(createdUnix: number, nowUnix: number): boolean {
  return nowUnix - createdUnix >= SWEEP_MARGIN_SECONDS;
}

/**
 * A succeeded PaymentIntent is a normal pay-between outcome, not an error.
 * A PaymentIntent inside the 30-minute margin is left alone even when the order is older.
 */
export function sweepPaymentIntent(status: string, createdUnix: number, nowUnix: number): SweepAction {
  if (!paymentIntentIsOldEnough(createdUnix, nowUnix)) return "too_new";
  if (status === "succeeded") return "leave_succeeded";
  if (status === "canceled") return "already_canceled";
  return "cancel";
}

export function isUnknownPaymentIntent(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /resource_missing/i.test(text) || /no such payment_intent/i.test(text);
}
