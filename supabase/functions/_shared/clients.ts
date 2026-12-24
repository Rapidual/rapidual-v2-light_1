import Stripe from "npm:stripe@17.5.0";
import { createClient } from "npm:@supabase/supabase-js@2";
import { resolveStripeCustomer } from "../../../packages/utils/src/stripeCustomer.ts";
import {
  interpretProfileStripeId,
  openStripeCustomer,
  StripeCustomerError,
} from "../../../packages/utils/src/stripeCustomer.ts";

export { StripeCustomerError };

// Deno-compatible Stripe client (fetch transport + SubtleCrypto for webhooks).
export const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") ?? "", {
  httpClient: Stripe.createFetchHttpClient(),
  // Every mutating call also sends its own idempotency key. One SDK retry
  // replays that key instead of creating a second charge. 10s matches
  // LAUNDRY_STRIPE_TIMEOUT_MS.
  timeout: 10_000,
  maxNetworkRetries: 1,
});
export const cryptoProvider = Stripe.createSubtleCryptoProvider();

/** True when a real Stripe secret is configured. Empty and placeholder keys are not. */
export function stripeConfigured(): boolean {
  const key = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
  return key.startsWith("sk_");
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

/** A client scoped to the calling user's JWT (respects RLS). */
export function userClient(req: Request) {
  return createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
}

/** Service-role client for privileged writes (bypasses RLS). Use sparingly. */
export const adminClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

/** JSON for the app. The message is fixed text. Stripe's own words stay on the server. */
export function customerErrorResponse(error: unknown): { ok: false; code: string; message: string; status: number } | null {
  if (!(error instanceof StripeCustomerError)) return null;
  return { ok: false, code: error.code, message: error.message, status: error.status };
}

/** Returns the Stripe customer id for a user, creating one if needed. */
export async function ensureCustomer(userId: string, email?: string): Promise<string> {
  return resolveStripeCustomer(userId, {
    read: async () => {
      const { data, error } = await adminClient
        .from("profiles")
        .select("stripe_customer_id")
        .eq("id", userId)
        .maybeSingle();
      const read = interpretProfileStripeId({ data, error });
      if (!read.ok) {
        console.error(JSON.stringify({ code: read.error.code }));
        throw read.error;
      }
      return read.stripeCustomerId;
    },
    create: async (idempotencyKey) => openStripeCustomer(userId, email, {
      create: (body) => stripe.customers.create(body, { idempotencyKey }),
      update: (id, body) => stripe.customers.update(id, body),
      search: async (query) => {
        const found = await stripe.customers.search({ query, limit: 1 });
        return found.data[0]?.id ?? null;
      },
    }),
    claimIfNull: async (customerId) => {
      await adminClient
        .from("profiles")
        .update({ stripe_customer_id: customerId })
        .eq("id", userId)
        .is("stripe_customer_id", null);
    },
  });
}
