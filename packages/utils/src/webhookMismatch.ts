/**
 * Classify a succeeded charge before any order write.
 * The paid / charged / tipped updates stay in the webhook. This function
 * only decides whether those updates are allowed.
 */

import { decideSucceededCharge, type ExpectedOrderPayment, type StripeChargeView } from "./billing.ts";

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

/** Stripe idempotency key for the one full refund of a charge on a canceled retail order. */
export function canceledRetailRefundKey(paymentIntentId: string): string {
  return `refund-canceled:${paymentIntentId}`;
}

export function shouldRefundCanceledRetail(kind: string, reason: string | null): boolean {
  return kind === "cart" && reason === "Retail order is canceled" && reason.length > 0;
}

export type CanceledRefundStatus = "pending" | "succeeded" | "failed";

export interface CanceledRetailRefund {
  id: string;
  status: CanceledRefundStatus;
  amount: number | null;
}

/** Metadata written on the refund our cancel path creates. */
export const AUTO_REFUND_METADATA = "canceled-order";

export function refundKind(kind: string | null | undefined): "bags" | "tip" | "cart" {
  if (kind === "bags" || kind === "tip" || kind === "cart") return kind;
  return "cart";
}

export function canceledRefundFailedMessage(kind: string): string {
  if (kind === "bags") return "canceled laundry refund failed";
  if (kind === "tip") return "canceled tip refund failed";
  return "canceled retail refund failed";
}

export interface RetrievedRefundSnapshot {
  status?: string | null;
  amount?: number | null;
  metadata?: Record<string, string> | null;
}

/**
 * The event snapshot is ignored. Status, amount, and ownership come from the
 * refund Stripe returned on retrieve. A missing retrieve is a retry.
 */
export function applyRetrievedRefund(input: {
  eventStatus: string | null;
  retrieved: RetrievedRefundSnapshot | null;
  capturedCents: number | null;
}): {
  retry: boolean;
  status: CanceledRefundStatus;
  ours: boolean;
  ack: boolean;
  kind: "bags" | "tip" | "cart";
  amount: number | null;
  captured: number | null;
} {
  if (!input.retrieved) {
    return {
      retry: true,
      status: "pending",
      ours: false,
      ack: false,
      kind: "cart",
      amount: null,
      captured: input.capturedCents,
    };
  }
  const status = normalizeRefundStatus(input.retrieved.status);
  const ours = input.retrieved.metadata?.rapidual_auto_refund === AUTO_REFUND_METADATA;
  const kind = refundKind(input.retrieved.metadata?.rapidual_kind);
  const amount = typeof input.retrieved.amount === "number" ? input.retrieved.amount : null;
  const capturedFromMeta = Number(input.retrieved.metadata?.rapidual_captured_cents);
  const captured = Number.isFinite(capturedFromMeta) && capturedFromMeta > 0
    ? capturedFromMeta
    : input.capturedCents;
  const ack = ours
    && status === "succeeded"
    && amount != null
    && captured != null
    && amount === captured
    && amount > 0;
  return { retry: false, status, ours, ack, kind, amount, captured };
}

/** pending stays open. succeeded is the auto-ack. failed and canceled alert. */
export function normalizeRefundStatus(status: string | null | undefined): CanceledRefundStatus {
  if (status === "succeeded") return "succeeded";
  if (status === "failed" || status === "canceled") return "failed";
  return "pending";
}

export function autoAckNote(refundId: string): string {
  return `auto: refund succeeded ${refundId}`;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return `${error.name} ${error.message}`;
  return String(error);
}

function stripeErrorCode(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const record = error as { code?: unknown; raw?: { code?: unknown } };
  if (typeof record.code === "string") return record.code;
  if (record.raw && typeof record.raw.code === "string") return record.raw.code;
  return "";
}

/** The charge was already refunded, including when an operator refunded it first. */
export function isChargeAlreadyRefunded(error: unknown): boolean {
  if (stripeErrorCode(error) === "charge_already_refunded") return true;
  return /charge_already_refunded|already been refunded/i.test(errorText(error));
}

/** A restricted key without refunds:write. The caller records one error row. */
export function isRefundPermissionError(error: unknown): boolean {
  if (stripeErrorCode(error) === "more_permissions_required") return true;
  const text = errorText(error);
  return /refund/i.test(text) && /permission|refunds:write/i.test(text);
}

/**
 * One full refund. A second call with the same PaymentIntent uses the same
 * Stripe idempotency key, so a racing webhook does not refund twice.
 */
export async function refundCanceledRetailCharge(
  createRefund: (idempotencyKey: string) => Promise<{ id: string; status?: string | null; amount?: number | null }>,
  paymentIntentId: string,
): Promise<CanceledRetailRefund> {
  const created = await createRefund(canceledRetailRefundKey(paymentIntentId));
  return {
    id: created.id,
    status: normalizeRefundStatus(created.status),
    amount: typeof created.amount === "number" ? created.amount : null,
  };
}

/** The refund Stripe already has for this PaymentIntent, if the create was refused. */
export function existingCanceledRefund(
  refunds: ReadonlyArray<{ id: string; status?: string | null; amount?: number | null }>,
): CanceledRetailRefund | null {
  const found = refunds.find((refund) => refund.id.trim().length > 0);
  if (!found) return null;
  return {
    id: found.id,
    status: normalizeRefundStatus(found.status),
    amount: typeof found.amount === "number" ? found.amount : null,
  };
}
