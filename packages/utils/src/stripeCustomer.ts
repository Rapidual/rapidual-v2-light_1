/** Deterministic per user. Stripe returns the original customer for this key. */
export function stripeCustomerIdempotencyKey(userId: string): string {
  return `customer-create:${userId}`;
}

/**
 * Body of customers.create. Email and name stay off this call so a later
 * email change still matches the idempotency key. Stripe rejects a second
 * use of the key when the parameters differ.
 */
export function stripeCustomerCreateParams(userId: string): { metadata: { user_id: string } } {
  return { metadata: { user_id: userId } };
}

export const STRIPE_CUSTOMER_UNAVAILABLE_CODE = "stripe_customer_unavailable";
export const STRIPE_CUSTOMER_UNAVAILABLE_MESSAGE = "We couldn't save your payment profile. Try again.";

export class StripeCustomerError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = "StripeCustomerError";
    this.code = code;
    this.status = status;
  }
}

export function isStripeIdempotencyError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const body = error as { code?: unknown; type?: unknown };
  const kind = `${typeof body.code === "string" ? body.code : ""} ${typeof body.type === "string" ? body.type : ""}`.toLowerCase();
  return kind.includes("idempotency");
}

/** Stripe's request id, for the server log. Not for the client. */
export function stripeRequestId(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const body = error as { requestId?: unknown; raw?: { requestId?: unknown } };
  if (typeof body.requestId === "string" && body.requestId.length > 0) return body.requestId;
  if (typeof body.raw?.requestId === "string" && body.raw.requestId.length > 0) return body.raw.requestId;
  return null;
}

export function stripeCustomerFailureLog(error: unknown): string {
  return JSON.stringify({
    code: STRIPE_CUSTOMER_UNAVAILABLE_CODE,
    requestId: stripeRequestId(error),
  });
}

export function profileReadFailure(): StripeCustomerError {
  return new StripeCustomerError("profile_read_failed", "We couldn't load your profile. Try again.", 500);
}

export function profileMissingFailure(): StripeCustomerError {
  return new StripeCustomerError("profile_missing", "We couldn't find your profile.", 409);
}

/** A PostgREST error is a failure. No row means the profile is gone. A row with a blank id is ready to claim. */
export function interpretProfileStripeId(result: {
  data: { stripe_customer_id?: string | null } | null;
  error: unknown;
}): { ok: true; stripeCustomerId: string | null } | { ok: false; error: StripeCustomerError } {
  if (result.error) return { ok: false, error: profileReadFailure() };
  if (!result.data) return { ok: false, error: profileMissingFailure() };
  const id = result.data.stripe_customer_id;
  return { ok: true, stripeCustomerId: typeof id === "string" && id.length > 0 ? id : null };
}

export type StripeCustomerApi = {
  create: (
    body: { metadata: { user_id: string } },
    opts: { idempotencyKey: string },
  ) => Promise<{ id: string }>;
  update: (id: string, body: { email: string }) => Promise<unknown>;
  search: (query: string) => Promise<string | null>;
};

async function saveEmail(
  id: string,
  email: string | undefined,
  stripe: StripeCustomerApi,
  log: (line: string) => void,
): Promise<void> {
  if (!email) return;
  try {
    await stripe.update(id, { email });
  } catch (error) {
    log(stripeCustomerFailureLog(error));
  }
}

/**
 * Create the customer with a stable body, then set the email. An idempotency
 * mismatch looks the customer up by metadata and continues. The thrown error
 * is fixed text; the Stripe request id is only written to the log.
 */
export async function openStripeCustomer(
  userId: string,
  email: string | undefined,
  stripe: StripeCustomerApi,
  log: (line: string) => void = (line) => console.error(line),
): Promise<string> {
  const idempotencyKey = stripeCustomerIdempotencyKey(userId);
  try {
    const customer = await stripe.create(stripeCustomerCreateParams(userId), { idempotencyKey });
    await saveEmail(customer.id, email, stripe, log);
    return customer.id;
  } catch (error) {
    if (isStripeIdempotencyError(error)) {
      try {
        const found = await stripe.search(`metadata['user_id']:'${userId}'`);
        if (found) {
          await saveEmail(found, email, stripe, log);
          return found;
        }
      } catch (searchError) {
        log(stripeCustomerFailureLog(searchError));
        throw new StripeCustomerError(STRIPE_CUSTOMER_UNAVAILABLE_CODE, STRIPE_CUSTOMER_UNAVAILABLE_MESSAGE, 502);
      }
    }
    log(stripeCustomerFailureLog(error));
    throw new StripeCustomerError(STRIPE_CUSTOMER_UNAVAILABLE_CODE, STRIPE_CUSTOMER_UNAVAILABLE_MESSAGE, 502);
  }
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
