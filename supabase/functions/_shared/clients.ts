import Stripe from "npm:stripe@17.5.0";
import { createClient } from "npm:@supabase/supabase-js@2";
import { resolveStripeCustomer } from "../../../packages/utils/src/stripeCustomer.ts";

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

/** Returns the Stripe customer id for a user, creating one if needed. */
export async function ensureCustomer(userId: string, email?: string): Promise<string> {
  return resolveStripeCustomer(userId, {
    read: async () => {
      const { data } = await adminClient
        .from("profiles")
        .select("stripe_customer_id")
        .eq("id", userId)
        .single();
      const id = data?.stripe_customer_id;
      return typeof id === "string" && id.length > 0 ? id : null;
    },
    create: async (idempotencyKey) => {
      const customer = await stripe.customers.create(
        { email, metadata: { user_id: userId } },
        { idempotencyKey },
      );
      return customer.id;
    },
    claimIfNull: async (customerId) => {
      await adminClient
        .from("profiles")
        .update({ stripe_customer_id: customerId })
        .eq("id", userId)
        .is("stripe_customer_id", null);
    },
  });
}
