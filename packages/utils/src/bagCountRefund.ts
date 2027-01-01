/**
 * Settles a "the bag count is wrong" report. No SDK here: the function passes in
 * the database and Stripe, and the tests pass in fakes.
 *
 * Server only, like billing.ts. It prices with the promo codes, which the app must not hold.
 */
import { quoteLaundryCharge } from "./billing.ts";

/** What comes back when WashHQ counted `counted` and it should have been `right`. The trip and the tip stay. */
export function bagCountRefundCents(counted: number, right: number, promoCode: string | null): number {
  if (!Number.isInteger(right) || right < 1 || right >= counted) return 0;
  return Math.max(0, quoteLaundryCharge(counted, promoCode).amountCents - quoteLaundryCharge(right, promoCode).amountCents);
}

/** What each lower count would give back, for the admin to choose from. */
export const refundChoices = (order: CountCase): { bags: number; cents: number }[] =>
  Array.from({ length: Math.max(0, order.counted_bags - 1) }, (_, i) => ({ bags: i + 1, cents: bagCountRefundCents(order.counted_bags, i + 1, order.promo_code) }));

export interface RefundToSend { refund_id: string; intent: string; cents: number; attempt: number }
export interface CountCase { counted_bags: number; promo_code: string | null }
export type StripeAnswer =
  | { ok: true; id: string; status: string | null }
  /** Stripe said no, and asking the same way again won't help. */
  | { ok: false; refused: true; message: string }
  /** No answer we can trust. The same key asks again without paying twice. */
  | { ok: false; refused: false };

export interface CountRefundDeps {
  read: (claimId: string) => Promise<CountCase>;
  decide: (claimId: string, bags: number | null, cents: number | null) => Promise<{ ok: true; refunds: RefundToSend[] } | { ok: false; message: string }>;
  /** The refund an earlier try already made, or null. Stripe forgets a key after a day, so the key alone isn't enough. */
  find: (input: RefundToSend) => Promise<StripeAnswer | null>;
  refund: (input: RefundToSend, idempotencyKey: string) => Promise<StripeAnswer>;
  finish: (refund: RefundToSend, status: "pending" | "succeeded" | "failed", stripeId: string | null, failure: string | null) => Promise<void>;
}

export type CountOutcome =
  | { status: "kept" }
  | { status: "refunded"; cents: number }
  | { status: "refused"; message: string }
  | { status: "failed"; message: string }
  | { status: "unknown" };

const settled = (status: string | null): "pending" | "succeeded" | "failed" =>
  status === "succeeded" ? "succeeded" : status === "failed" || status === "canceled" ? "failed" : "pending";

export const refundKey = (r: RefundToSend): string => `order-refund:${r.refund_id}:${r.attempt}`;

export type RefundSender = Pick<CountRefundDeps, "find" | "refund" | "finish">;

/** Sends what the database wrote down. Safe to call again after any answer, or none. */
export async function sendRefunds(refunds: readonly RefundToSend[], deps: RefundSender): Promise<{ failure: string | null; unknown: boolean }> {
  let failure: string | null = null;
  let unknown = false;
  for (const refund of refunds) {
    const answer = (await deps.find(refund)) ?? (await deps.refund(refund, refundKey(refund)));
    if (!answer.ok && !answer.refused) {
      unknown = true;
      continue;
    }
    const status = answer.ok ? settled(answer.status) : "failed";
    const why = answer.ok ? (status === "failed" ? "Stripe couldn't send it" : null) : answer.message;
    await deps.finish(refund, status, answer.ok ? answer.id : null, why);
    if (status === "failed") failure = why;
  }
  return { failure, unknown };
}

/** `bags` null keeps the count. Safe to call again after any answer, or none. */
export async function settleBagCount(claimId: string, bags: number | null, deps: CountRefundDeps): Promise<CountOutcome> {
  if (bags === null) {
    const kept = await deps.decide(claimId, null, null);
    return kept.ok ? { status: "kept" } : { status: "refused", message: kept.message };
  }
  const order = await deps.read(claimId);
  const cents = bagCountRefundCents(order.counted_bags, bags, order.promo_code);
  if (cents <= 0) return { status: "refused", message: "That count doesn't change the price." };
  const decided = await deps.decide(claimId, bags, cents);
  if (!decided.ok) return { status: "refused", message: decided.message };

  const { failure, unknown } = await sendRefunds(decided.refunds, deps);
  if (failure) return { status: "failed", message: failure };
  return unknown ? { status: "unknown" } : { status: "refunded", cents };
}
