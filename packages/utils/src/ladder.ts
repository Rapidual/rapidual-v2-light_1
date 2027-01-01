/**
 * Public bag prices in integer cents. The apps may import this file. It holds
 * no promo code: those stay on the server, in ./billing.ts.
 */
export const BAG_BASE_CENTS = 700;
export const BAG_STEP_CENTS = 50;
export const BAG_FLOOR_CENTS = 500;
/** Stripe's minimum charge. */
export const MIN_CHARGE_CENTS = 50;

/** Per-bag ladder tier in cents. 1 → 700, 5+ → 500. Applies to every bag. */
export function bagTierCents(bags: number): number {
  const n = Math.max(1, Math.floor(bags));
  return Math.max(BAG_FLOOR_CENTS, BAG_BASE_CENTS - BAG_STEP_CENTS * (n - 1));
}

/** Bags × tier, before any promo. */
export function bagSubtotalCents(bags: number): number {
  const n = Math.max(0, Math.floor(Number.isFinite(bags) ? bags : 0));
  return n > 0 ? n * bagTierCents(n) : 0;
}
