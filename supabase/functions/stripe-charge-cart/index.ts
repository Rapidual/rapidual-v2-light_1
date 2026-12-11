import { priceCartLines, type CartRequestLine } from "../../../packages/utils/src/billing.ts";
import { startCartPayment } from "../../../packages/utils/src/cartCharge.ts";
import { stripe, userClient, ensureCustomer, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";

// Creates the retail order server-side (pending_payment) and a PaymentIntent
// for the catalog subtotal. Client unit prices are ignored. The webhook flips
// the order to 'paid' only when the PaymentIntent matches this row.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" });

    const { items, routeId } = (await req.json()) as { items?: CartRequestLine[]; routeId?: string };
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

    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Not authenticated" }, 401);

    const { data: order, error } = await adminClient
      .from("retail_orders")
      .insert({ user_id: user.id, route_id: routeId ?? null, subtotal_cents: priced.subtotalCents })
      .select("id").single();
    if (error || !order) return json({ ok: false, message: error?.message ?? "Order create failed" }, 500);

    const { error: itemError } = await adminClient.from("retail_order_items").insert(
      priced.items.map((l) => ({
        retail_order_id: order.id,
        retailer_id: l.retailerId,
        product_id: l.productId,
        name: l.name,
        qty: l.qty,
        unit_price_cents: l.unitPriceCents,
      })),
    );
    if (itemError) {
      await adminClient.from("retail_orders").delete().eq("id", order.id);
      return json({ ok: false, message: itemError.message }, 500);
    }

    const payment = await startCartPayment({
      orderId: order.id,
      amountCents: priced.subtotalCents,
      ensureCustomer: () => ensureCustomer(user.id, user.email ?? undefined),
      createPaymentIntent: async ({ idempotencyKey, customerId, amountCents }) => {
        const intent = await stripe.paymentIntents.create({
          amount: amountCents,
          currency: "usd",
          customer: customerId,
          metadata: { kind: "cart", user_id: user.id, retail_order_id: order.id, amount_cents: String(amountCents) },
          automatic_payment_methods: { enabled: true },
        }, { idempotencyKey });
        return { id: intent.id, clientSecret: intent.client_secret };
      },
      readStatus: async () => {
        const { data } = await adminClient.from("retail_orders").select("status").eq("id", order.id).maybeSingle();
        return typeof data?.status === "string" ? data.status : "pending_payment";
      },
      cancelIfPending: async () => {
        const { data, error } = await adminClient.from("retail_orders")
          .update({ status: "canceled" })
          .eq("id", order.id)
          .eq("status", "pending_payment")
          .select("id");
        if (error) return { updated: false, error: error.message };
        return { updated: (data?.length ?? 0) > 0, error: null };
      },
      report: (event) => console.error(JSON.stringify(event)),
    });
    if (!payment.ok) return json({ ok: false, code: payment.code, message: payment.message }, 500);

    const { error: linkError } = await adminClient.from("retail_orders")
      .update({ stripe_payment_intent_id: payment.paymentIntentId })
      .eq("id", order.id)
      .eq("status", "pending_payment");
    if (linkError || !payment.clientSecret) {
      await stripe.paymentIntents.cancel(payment.paymentIntentId);
      return json({ ok: false, message: "Could not link payment" }, 500);
    }

    return json({
      ok: true,
      retailOrderId: order.id,
      clientSecret: payment.clientSecret,
      amountCents: priced.subtotalCents,
    });
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});
