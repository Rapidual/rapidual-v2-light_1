import { handleRecordBagCount } from "../../../packages/utils/src/edge/handlers.ts";
import { stripe, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeWashhq } from "../_shared/staff.ts";
import { stripeIdOf } from "../_shared/stripeView.ts";

// WashHQ records the bags that actually went out and charges the saved card
// for the server-side ladder (plus rush and an allow-listed promo). Does not
// mark the order paid — the webhook does that after the PaymentIntent matches.

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = await authorizeWashhq(req);
    if (!auth.ok) return auth.response;
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);
    const result = await handleRecordBagCount(await req.json(), {
      authorized: true,
      stripeConfigured: true,
      getOrder: async (orderId) => {
        const { data } = await adminClient.from("orders").select(
          "id, user_id, rush, promo_code, payment_status, stripe_payment_method_id, paid, amount_cents, stripe_payment_intent_id, bag_count",
        ).eq("id", orderId).maybeSingle();
        return data as never;
      },
      getStripeCustomerId: async (userId) => {
        const { data } = await adminClient.from("profiles").select("stripe_customer_id").eq("id", userId).maybeSingle();
        return (data?.stripe_customer_id as string | null) ?? null;
      },
      retrievePaymentMethodCustomer: async (paymentMethodId) => {
        const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
        return stripeIdOf(pm.customer);
      },
      retrievePaymentIntent: async (id) => {
        const intent = await stripe.paymentIntents.retrieve(id);
        return { id: intent.id, status: intent.status, amount: intent.amount };
      },
      createPaymentIntent: async (input) => {
        const intent = await stripe.paymentIntents.create({
          amount: input.amount,
          currency: "usd",
          customer: input.customer,
          payment_method: input.paymentMethod,
          payment_method_types: ["card"],
          metadata: input.metadata,
          description: `Rapidual laundry · ${input.metadata.bags} bag(s)`,
        }, { idempotencyKey: input.idempotencyKey });
        return { id: intent.id };
      },
      confirmPaymentIntent: async (id, paymentMethod) => {
        const confirmed = await stripe.paymentIntents.confirm(id, {
          payment_method: paymentMethod,
          off_session: true,
          error_on_requires_action: true,
        });
        return { id: confirmed.id, status: confirmed.status, amount: confirmed.amount };
      },
      updateOrder: async (id, patch, matchIntentId) => {
        let query = adminClient.from("orders").update(patch).eq("id", id);
        if (matchIntentId) query = query.eq("stripe_payment_intent_id", matchIntentId);
        const { error } = await query;
        return error?.message ?? null;
      },
    });
    return json(result.body, result.status);
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});
