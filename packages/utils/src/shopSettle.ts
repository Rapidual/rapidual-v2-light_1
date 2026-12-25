/**
 * Moves the money for store orders: charge what's coming, give back a hold, or send
 * a refund. No SDK here. The function passes in Stripe and the database, and the
 * tests pass in fakes.
 *
 * Every step starts by asking Stripe what already happened, because Stripe forgets
 * an idempotency key after about a day and we may be hearing about this late.
 */
export interface ShopStep { action: "capture" | "cancel" | "refund"; id: string; order_id: string; intent_id: string; cents: number; attempt: number }
export interface ShopIntent { id: string; status: string; amountReceived: number }
export type ShopRefundAnswer = { ok: true; id: string; status: string | null } | { ok: false; refused: boolean; message: string };

export interface ShopStripe {
  retrieve: (intentId: string) => Promise<ShopIntent>;
  capture: (intentId: string, cents: number, idempotencyKey: string) => Promise<ShopIntent>;
  cancel: (intentId: string, idempotencyKey: string) => Promise<ShopIntent>;
  /** The refund an earlier try made for this attempt, or null. */
  findRefund: (step: ShopStep) => Promise<{ id: string; status: string | null } | null>;
  refund: (step: ShopStep, idempotencyKey: string) => Promise<ShopRefundAnswer>;
}
export interface ShopLedger {
  captured: (intentId: string, cents: number) => Promise<void>;
  released: (paymentId: string, reason: string) => Promise<void>;
  refunded: (refundId: string, attempt: number, status: "pending" | "succeeded" | "failed", stripeId: string | null, failure: string | null) => Promise<void>;
}

/** "later": Stripe hasn't finished. The row stays, and the next run asks again. */
export type ShopStepResult = "done" | "later";

export async function settleShopStep(step: ShopStep, stripe: ShopStripe, ledger: ShopLedger): Promise<ShopStepResult> {
  if (step.action === "refund") {
    const found = await stripe.findRefund(step);
    const answer: ShopRefundAnswer = found ? { ok: true, ...found } : await stripe.refund(step, `shop-refund:${step.id}:${step.attempt}`);
    if (!answer.ok && !answer.refused) return "later";
    const status = !answer.ok || answer.status === "failed" || answer.status === "canceled" ? "failed" : answer.status === "succeeded" ? "succeeded" : "pending";
    await ledger.refunded(step.id, step.attempt, status, answer.ok ? answer.id : null, answer.ok ? (status === "failed" ? "Stripe couldn't send it" : null) : answer.message);
    return "done";
  }

  let intent = await stripe.retrieve(step.intent_id);
  if (step.action === "capture") {
    if (intent.status === "requires_capture") intent = await stripe.capture(step.intent_id, step.cents, `shop-capture:${step.order_id}`);
  } else if (intent.status !== "succeeded" && intent.status !== "canceled") {
    intent = await stripe.cancel(step.intent_id, `shop-cancel:${step.order_id}`);
  }
  if (intent.status === "canceled") {
    await ledger.released(step.id, step.action === "cancel" ? "the order ended" : "the hold ran out");
    return "done";
  }
  if (intent.status === "succeeded") {
    // For an order that ended, the database refuses this and someone is told. It can only happen by hand.
    await ledger.captured(intent.id, intent.amountReceived);
    return "done";
  }
  return "later";
}

export async function settleShopOrders(steps: readonly ShopStep[], stripe: ShopStripe, ledger: ShopLedger): Promise<{ done: number; later: number; failed: string[] }> {
  const out = { done: 0, later: 0, failed: [] as string[] };
  for (const step of steps) {
    try {
      out[await settleShopStep(step, stripe, ledger)] += 1;
    } catch (e) {
      // One bad row doesn't hold up the rest. Its lease runs out and it's tried again.
      out.failed.push(e instanceof Error ? e.message : "unknown");
    }
  }
  return out;
}
