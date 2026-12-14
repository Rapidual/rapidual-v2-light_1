import { MIN_CHARGE_CENTS, quoteLaundryCharge } from "@rapidual/utils";
import { MAX_BAGS } from "@/components/booking/model";

function firstParam(raw: string | string[] | null | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Bag count from the Home Order Now / stepper route param.
 * Missing or non-numeric values are not a count, so the schedule flow
 * keeps its own default. A selected count is clamped to the bookable range.
 */
export function parseBagCount(raw: string | string[] | undefined): number | null {
  const value = firstParam(raw);
  if (value == null) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return null;
  return Math.min(MAX_BAGS, n);
}

/**
 * Promo the laundry charge will actually take off the bag subtotal.
 * The charge path stores `orders.promo_code` and prices it with
 * `quoteLaundryCharge` (same allow-list as stripe-record-bag-count).
 * Unknown codes, zero discounts, and totals under the charge minimum
 * are not shown and are not sent.
 */
export function applicablePromo(raw: string | string[] | null | undefined, bags = 1): string | null {
  const value = firstParam(raw);
  if (!value) return null;
  const quote = quoteLaundryCharge(Math.max(1, bags), value);
  if (!quote.promoCode || quote.discountCents <= 0) return null;
  if (quote.amountCents < MIN_CHARGE_CENTS) return null;
  return quote.promoCode;
}

/** Route params for /schedule. A promo is included only when the charge path will apply it. */
export function scheduleRouteParams(bags: number, promo: string | null): { bags: string; promo?: string } {
  const count = parseBagCount(String(bags)) ?? 1;
  const code = applicablePromo(promo, count);
  return code ? { bags: String(count), promo: code } : { bags: String(count) };
}
