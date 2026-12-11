/** Deterministic per user. Stripe returns the original customer for this key. */
export function stripeCustomerIdempotencyKey(userId: string): string {
  return `customer-create:${userId}`;
}

/**
 * One Stripe customer per user. Callers that both see a null id create with the
 * same idempotency key. The profile update lands only where stripe_customer_id
 * is still null, and every caller returns the id from the re-read.
 */
export async function resolveStripeCustomer(
  userId: string,
  io: {
    read: () => Promise<string | null>;
    create: (idempotencyKey: string) => Promise<string>;
    claimIfNull: (customerId: string) => Promise<void>;
  },
): Promise<string> {
  const existing = await io.read();
  if (existing) return existing;

  const created = await io.create(stripeCustomerIdempotencyKey(userId));
  await io.claimIfNull(created);
  const stored = await io.read();
  if (!stored) throw new Error("stripe customer was not stored");
  return stored;
}
