/**
 * Map a Stripe refund onto a laundry, cart, or store order.
 * Totals always come from the current charge, so a replay or an older
 * delivery writes the same cumulative amount_refunded.
 */

export type OrderRefundStatus = "none" | "partial" | "full";

export interface ChargeRefundView {
  id: string;
  paymentIntentId: string | null;
  amount: number;
  amountRefunded: number;
}

export interface RecordedOrderRefund {
  outcome: "applied" | "unknown" | "over_refund" | "illegal";
  kind?: string;
  orderId?: string;
  amountRefunded?: number;
  refundStatus?: OrderRefundStatus;
  paymentStatus?: string;
}

export interface ChargeRefundIo {
  retrieveCharge(id: string): Promise<ChargeRefundView>;
  retrievePaymentIntent(id: string): Promise<{ id: string; latestChargeId: string | null }>;
  retrieveRefund(id: string): Promise<{ id: string; paymentIntentId: string | null; chargeId: string | null }>;
  recordRefund(intent: string, amountRefunded: number, chargeAmount: number): Promise<RecordedOrderRefund>;
  recordError(message: string, context: Record<string, string>): Promise<void>;
}

export type ChargeRefundResult =
  | { ok: true; outcome: "settled" | "ignored" }
  | { ok: false; retry: true };

const REFUND_EVENTS = new Set([
  "charge.refunded",
  "refund.updated",
  "refund.failed",
  "charge.refund.updated",
]);

export function isOrderRefundEvent(eventType: string): boolean {
  return REFUND_EVENTS.has(eventType);
}

export function refundStatusFor(amountRefunded: number, chargeAmount: number): OrderRefundStatus {
  if (amountRefunded <= 0) return "none";
  if (amountRefunded >= chargeAmount) return "full";
  return "partial";
}

export function laundryStatusAfterRefund(
  current: string,
  refundStatus: OrderRefundStatus,
): "paid" | "charged" | "partially_refunded" | "refunded" | null {
  const paidLike = current === "paid" || current === "charged"
    || current === "partially_refunded" || current === "refunded";
  if (!paidLike) return null;
  if (refundStatus === "full") return "refunded";
  if (refundStatus === "partial") return "partially_refunded";
  return current === "charged" ? "charged" : "paid";
}

/** Cart and store orders use the same paid signal, without laundry's charged value. */
export function paidStatusAfterRefund(
  current: string,
  refundStatus: OrderRefundStatus,
): "paid" | "partially_refunded" | "refunded" | null {
  if (current !== "paid" && current !== "partially_refunded" && current !== "refunded") return null;
  if (refundStatus === "full") return "refunded";
  if (refundStatus === "partial") return "partially_refunded";
  return "paid";
}

function stripeId(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value && typeof value === "object" && "id" in value && typeof (value as { id: unknown }).id === "string") {
    const id = (value as { id: string }).id.trim();
    return id.length > 0 ? id : null;
  }
  return null;
}

export function chargeViewFromStripe(charge: {
  id?: unknown;
  payment_intent?: unknown;
  amount?: unknown;
  amount_refunded?: unknown;
}): ChargeRefundView | null {
  if (typeof charge.id !== "string" || !charge.id.trim()) return null;
  if (typeof charge.amount !== "number" || !Number.isInteger(charge.amount) || charge.amount <= 0) return null;
  const refunded = typeof charge.amount_refunded === "number" && Number.isInteger(charge.amount_refunded)
    ? charge.amount_refunded
    : 0;
  return {
    id: charge.id.trim(),
    paymentIntentId: stripeId(charge.payment_intent),
    amount: charge.amount,
    amountRefunded: refunded,
  };
}

async function chargeForEvent(
  eventType: string,
  object: Record<string, unknown>,
  io: ChargeRefundIo,
): Promise<ChargeRefundView | null> {
  if (eventType === "charge.refunded") {
    const chargeId = typeof object.id === "string" ? object.id : null;
    if (!chargeId) return null;
    return io.retrieveCharge(chargeId);
  }
  const refundId = typeof object.id === "string" ? object.id : null;
  if (refundId && refundId.startsWith("re_")) {
    const refund = await io.retrieveRefund(refundId);
    if (refund.chargeId) return io.retrieveCharge(refund.chargeId);
    if (refund.paymentIntentId) {
      const intent = await io.retrievePaymentIntent(refund.paymentIntentId);
      if (intent.latestChargeId) return io.retrieveCharge(intent.latestChargeId);
    }
    return null;
  }
  const chargeId = stripeId(object.charge) ?? (typeof object.id === "string" && object.id.startsWith("ch_") ? object.id : null);
  if (chargeId) return io.retrieveCharge(chargeId);
  const intentId = stripeId(object.payment_intent);
  if (!intentId) return null;
  const intent = await io.retrievePaymentIntent(intentId);
  if (!intent.latestChargeId) return null;
  return io.retrieveCharge(intent.latestChargeId);
}

/**
 * Apply one refund event. Unknown PaymentIntents and over-refunds are recorded
 * and acknowledged. A Stripe or database failure asks for a retry.
 */
export async function applyOrderRefundEvent(
  eventType: string,
  object: unknown,
  io: ChargeRefundIo,
  eventId: string,
): Promise<ChargeRefundResult> {
  if (!isOrderRefundEvent(eventType)) return { ok: true, outcome: "ignored" };
  const row = object && typeof object === "object" ? object as Record<string, unknown> : {};
  let charge: ChargeRefundView | null;
  try {
    charge = await chargeForEvent(eventType, row, io);
  } catch (error) {
    const message = error instanceof Error ? error.message : "refund charge retrieve failed";
    await io.recordError("refund charge retrieve failed", {
      stripe_event_id: eventId,
      event_type: eventType,
      detail: message.slice(0, 200),
    });
    return { ok: false, retry: true };
  }
  if (!charge) {
    await io.recordError("refund event missing charge", {
      stripe_event_id: eventId,
      event_type: eventType,
    });
    return { ok: true, outcome: "ignored" };
  }
  if (!charge.paymentIntentId) {
    await io.recordError("refund charge missing PaymentIntent", {
      stripe_event_id: eventId,
      event_type: eventType,
      charge_id: charge.id,
    });
    return { ok: true, outcome: "ignored" };
  }
  if (charge.amountRefunded > charge.amount) {
    await io.recordError("refund greater than the charge", {
      stripe_event_id: eventId,
      event_type: eventType,
      intent_id: charge.paymentIntentId,
      amount_refunded: String(charge.amountRefunded),
      charge_amount: String(charge.amount),
    });
    return { ok: true, outcome: "ignored" };
  }

  let recorded: RecordedOrderRefund;
  try {
    recorded = await io.recordRefund(charge.paymentIntentId, charge.amountRefunded, charge.amount);
  } catch (error) {
    const message = error instanceof Error ? error.message : "order refund was not recorded";
    await io.recordError("order refund was not recorded", {
      stripe_event_id: eventId,
      event_type: eventType,
      intent_id: charge.paymentIntentId,
      detail: message.slice(0, 200),
    });
    return { ok: false, retry: true };
  }

  if (recorded.outcome === "unknown") {
    await io.recordError("refund for an unknown PaymentIntent", {
      stripe_event_id: eventId,
      event_type: eventType,
      intent_id: charge.paymentIntentId,
    });
    return { ok: true, outcome: "ignored" };
  }
  if (recorded.outcome === "over_refund") {
    await io.recordError("refund greater than the charge", {
      stripe_event_id: eventId,
      event_type: eventType,
      intent_id: charge.paymentIntentId,
      amount_refunded: String(charge.amountRefunded),
      charge_amount: String(charge.amount),
    });
    return { ok: true, outcome: "ignored" };
  }
  if (recorded.outcome === "illegal") {
    await io.recordError("refund cannot move this order", {
      stripe_event_id: eventId,
      event_type: eventType,
      intent_id: charge.paymentIntentId,
      order_id: recorded.orderId ?? "",
      payment_status: recorded.paymentStatus ?? "",
    });
    return { ok: true, outcome: "ignored" };
  }
  return { ok: true, outcome: "settled" };
}
