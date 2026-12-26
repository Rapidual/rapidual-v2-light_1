import { settleShopOrders, type ShopLedger, type ShopStep, type ShopStripe } from "../../../packages/utils/src/shopSettle.ts";
import { stripe } from "./clients.ts";
import { paymentLifecycleOn, refuseCaptureOutsideHold } from "./paymentLifecycle.ts";
import { rpc } from "./jobPayments.ts";

interface RawIntent { id: string; status: string; amount_received?: number | null }
const view = (pi: RawIntent) => ({ id: pi.id, status: pi.status, amountReceived: pi.amount_received ?? 0 });

const shopStripe: ShopStripe = {
  retrieve: async (id) => view(await stripe.paymentIntents.retrieve(id)),
  capture: async (id, cents, idempotencyKey) => {
    if (await paymentLifecycleOn()) {
      const current = await stripe.paymentIntents.retrieve(id);
      await refuseCaptureOutsideHold(current.amount, cents);
    }
    return view(await stripe.paymentIntents.capture(id, { amount_to_capture: cents }, { idempotencyKey }));
  },
  cancel: async (id, idempotencyKey) => {
    try {
      return view(await stripe.paymentIntents.cancel(id, {}, { idempotencyKey }));
    } catch {
      // It finished while we were asking. Its real state decides what happens next.
      return view(await stripe.paymentIntents.retrieve(id));
    }
  },
  findRefund: async (step) => {
    const made = await stripe.refunds.list({ payment_intent: step.intent_id, limit: 100 });
    const mine = made.data.find((r) => r.metadata?.rapidual_shop_refund === step.id && r.metadata?.rapidual_attempt === String(step.attempt));
    return mine ? { id: mine.id, status: mine.status } : null;
  },
  refund: async (step, idempotencyKey) => {
    try {
      const made = await stripe.refunds.create({
        payment_intent: step.intent_id,
        amount: step.cents,
        reason: "requested_by_customer",
        metadata: { rapidual_shop_refund: step.id, rapidual_attempt: String(step.attempt) },
      }, { idempotencyKey });
      return { ok: true, id: made.id, status: made.status };
    } catch (error) {
      const failed = error as { type?: string; message?: string };
      // Only an answer about this request is a no. A timeout, a rate limit, or a 500 isn't.
      const refused = failed.type === "StripeInvalidRequestError" || failed.type === "StripePermissionError" || failed.type === "StripeCardError";
      return { ok: false, refused, message: (failed.message ?? "Stripe refused it").slice(0, 200) };
    }
  },
};

const ledger: ShopLedger = {
  captured: (intentId, cents) => rpc("shop_payment_captured", { p_intent: intentId, p_captured: cents }),
  released: (paymentId, reason) => rpc("shop_payment_released", { p_payment: paymentId, p_reason: reason }),
  refunded: (refundId, attempt, status, stripeId, failure) =>
    rpc("finish_shop_refund", { p_refund: refundId, p_attempt: attempt, p_status: status, p_stripe_id: stripeId, p_failure: failure }),
};

/** Everything that's waiting. Safe to call at any time, and twice at once. */
export async function settleShop(): Promise<{ done: number; later: number; failed: string[] }> {
  return settleShopOrders(await rpc<ShopStep[]>("claim_shop_payments", {}) ?? [], shopStripe, ledger);
}
