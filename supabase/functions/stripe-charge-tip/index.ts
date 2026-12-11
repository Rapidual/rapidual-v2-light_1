import { stripe, userClient, ensureCustomer, adminClient, stripeConfigured, customerErrorResponse } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";

// 100% of tips go to the driver. The amount is stored on the order before the
// client confirms, and the webhook copies it onto tip_cents only if the
// PaymentIntent matches that stored amount and customer.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" });

    const { orderId, tipCents } = await req.json();
    const cents = Number(tipCents);
    if (!orderId || !Number.isInteger(cents) || cents < 50 || cents > 20000)
      return json({ ok: false, message: "Invalid tip" }, 400);

    const supa = userClient(req);
    const { data: { user } } = await supa.auth.getUser();
    if (!user) return json({ ok: false, message: "Not authenticated" }, 401);

    const { data: order } = await supa.from("orders").select("id").eq("id", orderId).single();
    if (!order) return json({ ok: false, message: "Order not found" }, 404);

    const customer = await ensureCustomer(user.id, user.email ?? undefined);
    const intent = await stripe.paymentIntents.create({
      amount: cents,
      currency: "usd",
      customer,
      metadata: { kind: "tip", user_id: user.id, order_id: orderId, tip_cents: String(cents) },
      automatic_payment_methods: { enabled: true },
    });
    if (!intent.client_secret) return json({ ok: false, message: "Could not start tip" }, 500);

    const { error } = await adminClient.from("orders").update({
      stripe_tip_payment_intent_id: intent.id,
      pending_tip_cents: cents,
    }).eq("id", orderId).eq("user_id", user.id);
    if (error) {
      await stripe.paymentIntents.cancel(intent.id);
      return json({ ok: false, message: error.message }, 500);
    }

    return json({ ok: true, clientSecret: intent.client_secret, amountCents: cents });
  } catch (e) {
    const customerError = customerErrorResponse(e);
    if (customerError) return json({ ok: false, code: customerError.code, message: customerError.message }, customerError.status);
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});
