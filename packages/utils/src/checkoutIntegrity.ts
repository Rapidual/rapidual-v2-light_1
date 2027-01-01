/**
 * Checkout integrity helpers. No promo codes live here, so the apps may import
 * the flag reader. Charges still come from billing.ts on the server.
 */

/** True only when app_settings.checkout_integrity.enabled is true. Missing means off. */
export function checkoutIntegrityEnabled(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return (value as { enabled?: unknown }).enabled === true;
}

/**
 * SetupIntent key for a laundry card save. Status is part of the key so a later
 * "update card" after a decline is a new SetupIntent, while a double-tap in the
 * same status reuses the first one.
 */
export function laundrySetupIdempotencyKey(input: {
  orderId: string;
  userId: string;
  paymentStatus: string;
}): string {
  return `laundry-setup-${input.orderId}-${input.userId}-${input.paymentStatus}`;
}

/** Amount change on an open laundry PaymentIntent. Same order, intent, and cents replay. */
export function laundryAmountUpdateIdempotencyKey(input: {
  orderId: string;
  intentId: string;
  amountCents: number;
}): string {
  return `laundry-amount-${input.orderId}-${input.intentId}-${input.amountCents}`;
}

const CLIENT_MONEY_KEYS = [
  "amountCents",
  "amount_cents",
  "totalCents",
  "total_cents",
  "unitPriceCents",
  "unit_price_cents",
  "priceCents",
  "discountCents",
  "subtotalCents",
] as const;

/** Client money fields the integrity guard refuses. seenCents stays a display check. */
export function clientMoneyFields(body: Record<string, unknown> | null | undefined): string[] {
  if (!body) return [];
  return CLIENT_MONEY_KEYS.filter((key) => Object.prototype.hasOwnProperty.call(body, key));
}
