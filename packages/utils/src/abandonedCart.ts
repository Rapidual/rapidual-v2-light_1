/** What the abandoned-cart sweeper may do with one PaymentIntent. */
export type SweepAction = "leave_succeeded" | "already_canceled" | "cancel";

/**
 * A succeeded PaymentIntent is never canceled and its order is not changed.
 * A PaymentIntent that is already canceled is left alone. Cancel is idempotent
 * because a later pass sees that status and does not call Stripe again.
 */
export function sweepPaymentIntent(status: string): SweepAction {
  if (status === "succeeded") return "leave_succeeded";
  if (status === "canceled") return "already_canceled";
  return "cancel";
}
