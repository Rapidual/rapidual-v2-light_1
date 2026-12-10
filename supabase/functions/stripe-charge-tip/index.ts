import { handleChargeTip } from "../../../packages/utils/src/edge/handlers.ts";
import { stripe, userClient, ensureCustomer, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";

// 100% of tips go to the driver. The amount is stored on the order before the
// client confirms, and the webhook copies it onto tip_cents only if the
// PaymentIntent matches that stored amount and customer.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = await req.json();
    const supa = userClient(req);
    const { data: { user } } = await supa.auth.getUser();
    const result = await handleChargeTip(body, user ? { id: user.id, email: user.email ?? undefined } : null, {
      stripeConfigured: stripeConfigured(),
      getOrder: async (orderId, userId) => {
        const { data } = await supa.from("orders").select("id").eq("id", orderId).eq("user_id", userId).maybeSingle();
        return data ? { id: data.id as string } : null;
      },
      ensureCustomer: (userId, email) => ensureCustomer(userId, email),
      createPaymentIntent: async (input) => {
        const intent = await stripe.paymentIntents.create({
          amount: input.amount,
          currency: "usd",
          customer: input.customer,
          metadata: input.metadata,
          automatic_payment_methods: { enabled: true },
        });
        return { id: intent.id, client_secret: intent.client_secret, status: intent.status };
      },
      cancelPaymentIntent: async (id) => {
        await stripe.paymentIntents.cancel(id);
      },
      saveTip: async (orderId, userId, paymentIntentId, cents) => {
        const { error } = await adminClient.from("orders").update({
          stripe_tip_payment_intent_id: paymentIntentId,
          pending_tip_cents: cents,
        }).eq("id", orderId).eq("user_id", userId);
        return error?.message ?? null;
      },
    });
    return json(result.body, result.status);
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});
