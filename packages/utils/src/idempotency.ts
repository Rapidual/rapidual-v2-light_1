/**
 * Stripe idempotency key for the laundry bag charge.
 * It is derived from the order (and the claimed payment row), never from the bag count.
 * Two counts of one order therefore cannot create two PaymentIntents.
 * The attempt number and the clock are intentionally absent.
 */
export function laundryChargeIdempotencyKey(input: {
  orderId: string;
  /** Ignored. Present so a caller cannot put the count back into the key by accident. */
  bagCount?: number;
  rush?: boolean;
  promoCode?: string | null;
  paymentMethodId?: string;
  /** The payments row claimed under the order lock. Not the bag count. */
  paymentId?: string | null;
}): string {
  void input.bagCount;
  void input.rush;
  void input.promoCode;
  void input.paymentMethodId;
  if (input.paymentId) return `laundry-${input.orderId}-${input.paymentId}`;
  return `laundry-${input.orderId}`;
}
