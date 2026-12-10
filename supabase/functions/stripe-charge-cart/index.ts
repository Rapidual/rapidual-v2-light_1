import { priceCartLines, type CartRequestLine, type PricedCartLine } from "../../../packages/utils/src/billing.ts";
import {
  cartCheckoutFingerprint,
  checkoutAttemptRequired,
  decideCheckoutAttempt,
  legacyCheckoutKey,
  parseCheckoutAttemptId,
  runCartCheckout,
  type CheckoutOrder,
} from "../../../packages/utils/src/cartCheckout.ts";
import { recordBackendError } from "../_shared/backendErrors.ts";
import { stripe, userClient, ensureCustomer, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { refuseIfDeletionPending } from "../_shared/deletionPending.ts";
import { corsHeaders, json } from "../_shared/cors.ts";

// One checkoutAttemptId, one retail order, one PaymentIntent. The id is a
// UUID the client creates once and sends again on every retry. Build 6 omits
// it. Unless REQUIRE_CHECKOUT_ATTEMPT_ID is 1 or true, a missing id becomes
// legacy:<sha256> of the user, the priced cart, and the previous settled order
// for that cart (or 0). That string is the unique key and the Stripe
// idempotency key, so a double tap still creates one PaymentIntent.
// Each legacy call is counted in private.legacy_checkout_uses.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" });

    const body = await req.json() as { items?: CartRequestLine[]; routeId?: string; checkoutAttemptId?: unknown };
    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Not authenticated" }, 401);
    const decision = decideCheckoutAttempt(
      parseCheckoutAttemptId(body.checkoutAttemptId, req.headers.get("Idempotency-Key")),
      checkoutAttemptRequired(Deno.env.get("REQUIRE_CHECKOUT_ATTEMPT_ID")),
    );
    if (!decision.ok) return json({ ok: false, code: decision.code, message: decision.message }, 400);

    const items = body.items;
    const ids = [...new Set((items ?? []).map((l) => l?.productId).filter((id): id is string => typeof id === "string" && id.length > 0))];
    const { data: products, error: catalogError } = ids.length
      ? await adminClient.from("retail_products").select("id, retailer_id, name, unit_price_cents, active").in("id", ids)
      : { data: [], error: null };
    if (catalogError) return json({ ok: false, message: "Could not load prices" }, 500);

    const priced = priceCartLines(items, (products ?? []).map((p) => ({
      id: p.id as string,
      retailerId: p.retailer_id as string,
      name: p.name as string,
      unitPriceCents: p.unit_price_cents as number,
      active: p.active !== false,
    })));
    if (!priced.ok) return json({ ok: false, message: priced.message }, 400);

    const pending = await refuseIfDeletionPending(user.id);
    if (pending) return pending;

    const customer = await ensureCustomer(user.id, user.email ?? undefined);
    const routeId = typeof body.routeId === "string" ? body.routeId : null;
    let attemptId: string;
    if (decision.mode === "client") {
      attemptId = decision.id;
    } else {
      const version = await legacyCartVersion(user.id, cartCheckoutFingerprint(priced.items));
      if (version === null) return json({ ok: false, message: "Could not start the checkout. Retry." }, 500);
      attemptId = await legacyCheckoutKey(user.id, priced.items, version, routeId);
      const { error: noted } = await adminClient.rpc("note_legacy_checkout", {
        p_user: user.id,
        p_attempt: attemptId,
      });
      if (noted) console.error("legacy checkout was not recorded", noted);
    }
    const result = await runCartCheckout({
      userId: user.id,
      attemptId,
      customerId: customer,
      routeId,
      subtotalCents: priced.subtotalCents,
      items: priced.items,
    }, checkoutIo(user.id));

    if (!result.ok) {
      return json({ ok: false, code: result.code, message: result.message, paymentCancelled: result.paymentCancelled }, result.status);
    }
    return json({
      ok: true,
      retailOrderId: result.retailOrderId,
      clientSecret: result.clientSecret,
      amountCents: result.amountCents,
    });
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});

async function legacyCartVersion(userId: string, fingerprint: string): Promise<string | null> {
  const { data, error } = await adminClient.from("retail_orders")
    .select("id")
    .eq("user_id", userId)
    .eq("checkout_fingerprint", fingerprint)
    .neq("status", "pending_payment")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return typeof data?.id === "string" ? data.id : "0";
}

function checkoutIo(userId: string) {
  return {
    async claim(input: {
      userId: string;
      attemptId: string;
      routeId: string | null;
      subtotalCents: number;
      fingerprint: string;
      items: PricedCartLine[];
    }) {
      const { data, error } = await adminClient.rpc("claim_retail_checkout", {
        p_user: input.userId,
        p_attempt: input.attemptId,
        p_route: input.routeId,
        p_subtotal: input.subtotalCents,
        p_fingerprint: input.fingerprint,
        p_items: input.items.map((line) => ({
          product_id: line.productId,
          retailer_id: line.retailerId,
          name: line.name,
          qty: line.qty,
          unit_price_cents: line.unitPriceCents,
        })),
      });
      if (error || !data || typeof data !== "object") return { outcome: "invalid" as const };
      const row = data as {
        outcome?: string;
        order_id?: string;
        status?: string;
        subtotal_cents?: number;
        stripe_payment_intent_id?: string | null;
        checkout_pi_attempt?: number;
      };
      if (row.outcome === "conflict") return { outcome: "conflict" as const };
      if (row.outcome !== "created" && row.outcome !== "existing") return { outcome: "invalid" as const };
      return { outcome: row.outcome, order: readOrder(row) };
    },
    async createPaymentIntent(input: {
      amount: number;
      customerId: string;
      metadata: Record<string, string>;
      idempotencyKey: string;
    }) {
      const pi = await stripe.paymentIntents.create({
        amount: input.amount,
        currency: "usd",
        customer: input.customerId,
        metadata: input.metadata,
        automatic_payment_methods: { enabled: true },
      }, { idempotencyKey: input.idempotencyKey });
      return { id: pi.id, clientSecret: pi.client_secret, status: pi.status, amount: pi.amount };
    },
    async retrievePaymentIntent(id: string) {
      const pi = await stripe.paymentIntents.retrieve(id);
      return { id: pi.id, clientSecret: pi.client_secret, status: pi.status, amount: pi.amount };
    },
    async linkPaymentIntent(orderId: string, paymentIntentId: string) {
      const { data, error } = await adminClient.rpc("attach_retail_payment_intent", {
        p_order: orderId,
        p_user: userId,
        p_intent: paymentIntentId,
      });
      if (error) return { error: error.message };
      if (data !== true) return { error: "payment was not linked" };
      return { error: null };
    },
    async readCheckout(orderId: string) {
      const { data, error } = await adminClient.from("retail_orders")
        .select("id, status, subtotal_cents, stripe_payment_intent_id, checkout_pi_attempt")
        .eq("id", orderId)
        .maybeSingle();
      if (error || !data) return null;
      return readOrder({
        order_id: data.id as string,
        status: data.status as string,
        subtotal_cents: data.subtotal_cents as number,
        stripe_payment_intent_id: data.stripe_payment_intent_id as string | null,
        checkout_pi_attempt: data.checkout_pi_attempt as number,
      });
    },
    async noteCanceledPaymentIntent(orderId: string) {
      const { data, error } = await adminClient.rpc("note_canceled_retail_payment", {
        p_order: orderId,
        p_user: userId,
      });
      if (error || typeof data !== "number") return 0;
      return data;
    },
    async cancelPaymentIntent(id: string) {
      const canceled = await stripe.paymentIntents.cancel(id);
      if (canceled.status !== "canceled") {
        await recordBackendError("stripe-charge-cart", `cancel returned ${canceled.status}`, {
          order_user_id: userId,
          payment_intent_id: id,
          cancel_status: canceled.status,
        });
      }
      return { status: canceled.status };
    },
    async recordError(message: string, context: Record<string, string>) {
      await recordBackendError("stripe-charge-cart", message, context);
    },
  };
}

function readOrder(row: {
  order_id?: string;
  status?: string;
  subtotal_cents?: number;
  stripe_payment_intent_id?: string | null;
  checkout_pi_attempt?: number;
}): CheckoutOrder {
  return {
    id: row.order_id ?? "",
    status: row.status ?? "pending_payment",
    subtotalCents: row.subtotal_cents ?? 0,
    paymentIntentId: row.stripe_payment_intent_id ?? null,
    piAttempt: row.checkout_pi_attempt ?? 1,
  };
}
