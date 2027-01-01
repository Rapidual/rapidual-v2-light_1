import type { RefundSender } from "../../../packages/utils/src/bagCountRefund.ts";
import { adminClient, stripe } from "./clients.ts";

/** How a refund from private.order_refunds goes to Stripe and gets written down. `label` is for the log. */
export const refundSender = (label: string): RefundSender => ({
  find: async (refund) => {
    try {
      const made = await stripe.refunds.list({ payment_intent: refund.intent, limit: 100 });
      const mine = made.data.find((r) => r.metadata?.rapidual_order_refund === refund.refund_id && r.metadata?.rapidual_attempt === String(refund.attempt));
      return mine ? { ok: true, id: mine.id, status: mine.status } : null;
    } catch {
      return { ok: false, refused: false };
    }
  },
  refund: async (refund, idempotencyKey) => {
    try {
      const made = await stripe.refunds.create({
        payment_intent: refund.intent,
        amount: refund.cents,
        reason: "requested_by_customer",
        metadata: { rapidual_order_refund: refund.refund_id, rapidual_attempt: String(refund.attempt) },
      }, { idempotencyKey });
      return { ok: true, id: made.id, status: made.status };
    } catch (error) {
      const failed = error as { type?: string; message?: string; statusCode?: number };
      // Only an answer about this request is a no. A timeout, a rate limit, or a 500 isn't.
      const refused = failed.type === "StripeInvalidRequestError" || failed.type === "StripePermissionError" || failed.type === "StripeCardError";
      console.error(label, refund.refund_id, failed.type ?? "unknown");
      return refused ? { ok: false, refused: true, message: (failed.message ?? "Stripe refused it").slice(0, 200) } : { ok: false, refused: false };
    }
  },
  finish: async (refund, status, stripeId, failure) => {
    const { error } = await adminClient.rpc("finish_order_refund", {
      p_refund: refund.refund_id, p_attempt: refund.attempt, p_status: status, p_stripe_id: stripeId, p_failure: failure,
    });
    // Stripe has it. The webhook will record it too.
    if (error) console.error(`${label} was not recorded`, refund.refund_id, error.message);
  },
});
