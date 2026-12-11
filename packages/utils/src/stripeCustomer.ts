/** One Stripe idempotency key per Rapidual user. A second create returns the first customer. */
export function stripeCustomerIdempotencyKey(userId: string): string {
  return `stripe-customer:${userId}`;
}

/**
 * One Stripe customer per user. Two callers can both see a null id. They create
 * with the same idempotency key, then the update lands only where
 * stripe_customer_id is still null. Both return the id from the re-read, so the
 * loser does not overwrite the winner. This is not an advisory lock.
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
