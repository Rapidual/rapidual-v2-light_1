import { useOwnedCard } from "../../../packages/utils/src/paymentMethodAccess.ts";
import { stripe, userClient, ensureCustomer, adminClient, stripeConfigured, customerErrorResponse } from "../_shared/clients.ts";
import { refuseIfDeletionPending } from "../_shared/deletionPending.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// One endpoint, three actions:
//   list   → saved cards for the signed-in user
//   setup  → SetupIntent + ephemeral key for PaymentSheet's "save card" mode
//   detach → remove a saved card
serve("stripe-payment-methods", async (req) => {
  const limited = await rateLimit(req, "stripe-payment-methods");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" });
    const { action, paymentMethodId } = await req.json();
    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Not authenticated" }, 401);
    if (action === "setup") {
      const pending = await refuseIfDeletionPending(user.id);
      if (pending) return pending;
    }
    const customer = await ensureCustomer(user.id, user.email ?? undefined);

    if (action === "list") {
      const methods = await stripe.paymentMethods.list({ customer, type: "card" });
      const cust = await stripe.customers.retrieve(customer) as { invoice_settings?: { default_payment_method?: string | null } };
      const def = cust.invoice_settings?.default_payment_method ?? null;
      return json({
        ok: true,
        cards: methods.data.map((m) => ({
          id: m.id,
          brand: m.card?.brand ?? "card",
          last4: m.card?.last4 ?? "····",
          exp: m.card ? `${String(m.card.exp_month).padStart(2, "0")}/${String(m.card.exp_year).slice(-2)}` : "",
          isDefault: m.id === def,
        })),
      });
    }

    if (action === "setup") {
      const key = await stripe.ephemeralKeys.create({ customer }, { apiVersion: "2024-06-20" });
      const intent = await stripe.setupIntents.create({ customer, automatic_payment_methods: { enabled: true } });
      return json({ ok: true, setupIntent: intent.client_secret, ephemeralKey: key.secret, customer });
    }

    if (action === "detach" || action === "set_default") {
      if (!paymentMethodId || typeof paymentMethodId !== "string") {
        return json({ ok: false, message: "Missing paymentMethodId" }, 400);
      }
      const owned = await useOwnedCard({
        callerCustomerId: customer,
        paymentMethodId,
        userId: user.id,
        action,
        retrieve: async (id) => {
          const pm = await stripe.paymentMethods.retrieve(id);
          const c = pm.customer;
          const owner = typeof c === "string" ? c : c?.id ?? null;
          return { customer: owner };
        },
        act: async () => {
          if (action === "detach") {
            await stripe.paymentMethods.detach(paymentMethodId);
            return;
          }
          await stripe.customers.update(customer, { invoice_settings: { default_payment_method: paymentMethodId } });
        },
        recordError: async (message, context) => {
          const { error } = await adminClient.rpc("record_backend_error", {
            p_source: "stripe-payment-methods",
            p_message: message,
            p_context: context,
          });
          if (error) console.error("record_backend_error", error);
        },
      });
      if (!owned.ok) return json({ ok: false, code: owned.code, message: owned.message }, owned.status);
      return json({ ok: true });
    }

    return json({ ok: false, message: "Unknown action" }, 400);
  } catch (e) {
    caught(req, e);
    const customerError = customerErrorResponse(e);
    if (customerError) return json({ ok: false, code: customerError.code, message: customerError.message }, customerError.status);
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});
