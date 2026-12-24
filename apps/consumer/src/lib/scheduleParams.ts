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

/** A code carried by a link. The server decides whether it is worth anything. */
export function promoParam(raw: string | string[] | null | undefined): string | null {
  return firstParam(raw);
}

/** Route params for /schedule. Pass a code only when it applies to this bag count. */
export function scheduleRouteParams(bags: number, promoCode: string | null): { bags: string; promo?: string } {
  const count = parseBagCount(String(bags)) ?? 1;
  return promoCode ? { bags: String(count), promo: promoCode } : { bags: String(count) };
}
