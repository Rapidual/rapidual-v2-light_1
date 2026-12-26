/**
 * Integer-cent money. Every split in this package stays in whole cents and
 * uses half-up rounding, matching Postgres `round(n)` on positive amounts.
 */

export function assertCents(value: number, label: string): number {
  if (!Number.isInteger(value)) {
    throw new Error(`${label} must be an integer number of cents`);
  }
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} is outside the safe integer range`);
  }
  return value;
}

export function assertNonNegativeCents(value: number, label: string): number {
  assertCents(value, label);
  if (value < 0) throw new Error(`${label} cannot be negative`);
  return value;
}

export function assertBps(value: number, label: string, max = 10_000): number {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new Error(`${label} must be an integer from 0 to ${max}`);
  }
  return value;
}

/** Half-up of (amountCents * bps) / 10_000. Works for negative amounts. */
export function bpsOf(amountCents: number, bps: number): number {
  assertCents(amountCents, "amount");
  assertBps(bps, "bps", 100_000);
  const sign = amountCents < 0 ? -1 : 1;
  const abs = Math.abs(amountCents);
  return sign * Math.floor((abs * bps + 5_000) / 10_000);
}

/**
 * Published US card pricing used as the settlement estimate: 2.9% + 30¢.
 * A zero or negative charge has no fee.
 */
export const STRIPE_FEE_BPS = 290;
export const STRIPE_FEE_FIXED_CENTS = 30;

export function stripeProcessingFeeCents(chargeCents: number): number {
  assertCents(chargeCents, "charge");
  if (chargeCents <= 0) return 0;
  return bpsOf(chargeCents, STRIPE_FEE_BPS) + STRIPE_FEE_FIXED_CENTS;
}

/**
 * Split `total` across `weights` so the parts are integers and sum to `total`.
 * Largest remainder, then lowest index, so the same inputs always produce the
 * same cents.
 */
export function allocateByWeight(total: number, weights: readonly number[]): number[] {
  assertCents(total, "total");
  if (weights.length === 0) {
    if (total !== 0) throw new Error("cannot allocate a non-zero total to no weights");
    return [];
  }
  for (const [i, weight] of weights.entries()) {
    if (!Number.isInteger(weight) || weight < 0) {
      throw new Error(`weight ${i} must be a non-negative integer`);
    }
  }
  const sign = total < 0 ? -1 : 1;
  const absTotal = Math.abs(total);
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  if (weightSum === 0) {
    if (absTotal !== 0) throw new Error("cannot allocate a non-zero total across zero weights");
    return weights.map(() => 0);
  }
  const raw = weights.map((weight) => (absTotal * weight) / weightSum);
  const floors = raw.map((value) => Math.floor(value));
  let remainder = absTotal - floors.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  const parts = [...floors];
  for (const row of order) {
    if (remainder <= 0) break;
    parts[row.index] = (parts[row.index] ?? 0) + 1;
    remainder -= 1;
  }
  return parts.map((part) => sign * part);
}

export function sumCents(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + assertCents(value, "part"), 0);
}
