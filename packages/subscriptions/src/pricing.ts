import { bagSubtotalCents, bagTierCents } from "@rapidual/utils";
import type { PlanDiscount } from "./types.ts";

export { bagSubtotalCents, bagTierCents };

export interface SubscriptionQuote {
  bags: number;
  tierCents: number;
  subtotalCents: number;
  discountCents: number;
  prepaidBagsApplied: number;
  prepaidCents: number;
  amountCents: number;
}

function clampBags(bags: number): number {
  return Math.max(0, Math.floor(Number.isFinite(bags) ? bags : 0));
}

function discountCentsFor(subtotalCents: number, discount: PlanDiscount | undefined): number {
  if (subtotalCents <= 0 || !discount) return 0;
  const bps = Math.max(0, Math.floor(discount.percentBps ?? 0));
  const percentOff = Math.round((subtotalCents * Math.min(bps, 10_000)) / 10_000);
  const afterPercent = Math.max(0, subtotalCents - percentOff);
  const flat = Math.max(0, Math.floor(discount.cents ?? 0));
  return Math.min(subtotalCents, percentOff + Math.min(flat, afterPercent));
}

/**
 * Recurring laundry quote. Ladder first, then the plan discount, then prepaid
 * bag credits at the discounted per-bag amount. Never below zero.
 */
export function quoteSubscriptionPickup(
  bags: number,
  discount?: PlanDiscount,
  prepaidBagsAvailable = 0,
): SubscriptionQuote {
  const n = clampBags(bags);
  const tierCents = n > 0 ? bagTierCents(n) : 0;
  const subtotalCents = n > 0 ? bagSubtotalCents(n) : 0;
  const discountCents = discountCentsFor(subtotalCents, discount);
  const afterDiscount = subtotalCents - discountCents;
  const prepaidBagsApplied = Math.min(n, Math.max(0, Math.floor(prepaidBagsAvailable)));
  const perBagAfterDiscount = n > 0 ? Math.round(afterDiscount / n) : 0;
  const prepaidCents = Math.min(afterDiscount, prepaidBagsApplied * perBagAfterDiscount);
  return {
    bags: n,
    tierCents,
    subtotalCents,
    discountCents,
    prepaidBagsApplied,
    prepaidCents,
    amountCents: afterDiscount - prepaidCents,
  };
}

export function bundlePriceCents(bags: number, discount?: PlanDiscount): number {
  return quoteSubscriptionPickup(bags, discount, 0).amountCents;
}
