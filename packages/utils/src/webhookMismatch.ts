/**
 * Classify a succeeded charge before any order write.
 * The paid / charged / tipped updates stay in the webhook. This function
 * only decides whether those updates are allowed.
 */

import { decideSucceededCharge, type ExpectedOrderPayment, type StripeChargeView } from "./billing";

export interface ClassifiedCharge {
  action: "settle" | "already_settled" | "mismatch";
  kind: string;
  orderId: string | null;
  reason: string | null;
  expectedAmountCents: number | null;
}

function mismatch(
  kind: string,
  orderId: string | null,
  reason: string,
  expectedAmountCents: number | null,
): ClassifiedCharge {
  return { action: "mismatch", kind, orderId, reason, expectedAmountCents };
}

/**
 * Same gates as the webhook's settle path. A mismatch does not touch the order.
 * already_settled is a successful ack with no new mismatch row.
 */
export function classifySucceededCharge(input: {
  kind: string;
  orderId: string | null;
  view: StripeChargeView;
  expected: (ExpectedOrderPayment & { blocked?: boolean }) | null;
}): ClassifiedCharge {
  const { kind, view, expected } = input;
  const orderId = (input.orderId || "").trim() || null;

  if (kind === "cart") {
    if (!orderId) return mismatch("cart", null, "Missing retail order id", null);
    if (expected?.blocked) {
      return mismatch("cart", orderId, "Retail order is canceled", expected.expectedAmountCents);
    }
    return fromDecision("cart", orderId, view, expected);
  }

  if (kind !== "bags" && kind !== "tip") {
    return mismatch("unknown", orderId, "Unknown payment kind", null);
  }
  if (!orderId) return mismatch(kind, null, "Missing order id", null);
  return fromDecision(kind, orderId, view, expected);
}

function fromDecision(
  kind: string,
  orderId: string,
  view: StripeChargeView,
  expected: ExpectedOrderPayment | null,
): ClassifiedCharge {
  const decision = decideSucceededCharge(view, expected);
  if (decision.action === "reject") {
    return mismatch(kind, expected?.orderId ?? orderId, decision.reason, expected?.expectedAmountCents ?? null);
  }
  if (decision.action === "already_settled") {
    return {
      action: "already_settled",
      kind,
      orderId,
      reason: null,
      expectedAmountCents: expected?.expectedAmountCents ?? null,
    };
  }
  return {
    action: "settle",
    kind,
    orderId,
    reason: null,
    expectedAmountCents: expected?.expectedAmountCents ?? null,
  };
}
