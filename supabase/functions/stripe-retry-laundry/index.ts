import { applyChargeFailure, laundryChargeIdempotencyKey, quoteLaundryCharge } from "../../../packages/utils/src/billing.ts";
import { planBagCharge } from "../../../packages/utils/src/charges.ts";
import { stripe, userClient, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { stripeIdOf } from "../_shared/stripeView.ts";

// Customer retry after updating the card. Uses laundryChargeIdempotencyKey
// (no attempt counter). An open PaymentIntent is confirmed again; a new one
// is created only after that open intent is cancelled.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);
    const body = await req.json() as { orderId?: string };
    const orderId = body.orderId;
    if (!orderId) return json({ ok: false, message: "Missing orderId" }, 400);

    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Not authenticated" }, 401);

    const { data: order } = await adminClient.from("orders").select(
      "id, user_id, rush, promo_code, payment_status, stripe_payment_method_id, paid, amount_cents, stripe_payment_intent_id, bag_count, counted_at",
    ).eq("id", orderId).eq("user_id", user.id).maybeSingle();
    if (!order) return json({ ok: false, message: "Order not found" }, 404);
    if (order.paid === true || order.payment_status === "charged") {
      return json({ ok: true, alreadyCharged: true, message: "This order is already paid." });
    }
    if (order.payment_status !== "payment_needed" || !order.counted_at || !order.stripe_payment_method_id) {
      return json({ ok: false, message: "This order is not waiting on a card." }, 409);
    }
    const amountCents = order.amount_cents as number;
    const count = order.bag_count as number;
    if (!Number.isInteger(amountCents) || !Number.isInteger(count)) {
      return json({ ok: false, message: "This order has no counted charge." }, 409);
    }

    const { data: profile } = await adminClient.from("profiles").select("stripe_customer_id").eq("id", user.id).maybeSingle();
    const customerId = (profile?.stripe_customer_id as string | null) ?? null;
    if (!customerId) return json({ ok: false, message: "Customer has no Stripe profile" }, 409);
    const paymentMethodId = order.stripe_payment_method_id as string;
    const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
    if (stripeIdOf(pm.customer) !== customerId) {
      return json({ ok: false, message: "Saved card does not belong to this customer" }, 409);
    }

    let existing: { id: string; status: string; amount: number } | null = null;
    const storedId = order.stripe_payment_intent_id as string | null;
    if (storedId) {
      const loaded = await stripe.paymentIntents.retrieve(storedId);
      existing = { id: loaded.id, status: loaded.status, amount: loaded.amount };
    }
    const quote = quoteLaundryCharge(count, (order.promo_code as string | null) ?? null);
    const plan = planBagCharge({
      orderId: order.id as string,
      bagCount: count,
      amountCents,
      promoCode: quote.promoCode,
      paymentMethodId,
      rush: order.rush === true,
      storedBagCount: count,
      paid: false,
      existing,
    });
    if (plan.action === "already_charged" || plan.action === "pending") {
      return json({ ok: true, alreadyCharged: plan.action === "already_charged", paymentIntentId: plan.paymentIntentId });
    }
    if (plan.action === "reject_recount") return json({ ok: false, message: plan.message }, 409);

    let intentId = plan.action === "confirm_existing" ? plan.paymentIntentId : "";
    if (plan.action === "create") {
      if (plan.cancelPaymentIntentId) {
        try {
          await stripe.paymentIntents.cancel(plan.cancelPaymentIntentId);
        } catch {
          const current = await stripe.paymentIntents.retrieve(plan.cancelPaymentIntentId);
          if (current.status === "succeeded") {
            return json({ ok: true, alreadyCharged: true, paymentIntentId: current.id });
          }
        }
      }
      const created = await stripe.paymentIntents.create({
        amount: amountCents,
        currency: "usd",
        customer: customerId,
        payment_method: paymentMethodId,
        payment_method_types: ["card"],
        metadata: {
          kind: "bags",
          order_id: order.id as string,
          user_id: user.id,
          bags: String(count),
          amount_cents: String(amountCents),
        },
        description: `Rapidual laundry · ${count} bag(s)`,
      }, {
        idempotencyKey: laundryChargeIdempotencyKey({
          orderId: order.id as string,
          bagCount: count,
          rush: order.rush === true,
          promoCode: quote.promoCode,
          paymentMethodId,
        }),
      });
      intentId = created.id;
      await adminClient.from("orders").update({
        stripe_payment_intent_id: intentId,
        payment_status: "charging",
      }).eq("id", order.id);
    }

    try {
      const confirmed = await stripe.paymentIntents.confirm(intentId, {
        payment_method: paymentMethodId,
        off_session: true,
        error_on_requires_action: true,
      });
      if (confirmed.status === "succeeded" || confirmed.status === "processing") {
        return json({ ok: true, status: confirmed.status, paymentIntentId: intentId, message: "Card updated. We'll retry this charge." });
      }
    } catch (e) {
      const current = await stripe.paymentIntents.retrieve(intentId);
      if (current.status === "succeeded" || current.status === "processing") {
        return json({ ok: true, status: current.status, paymentIntentId: intentId });
      }
      const status = applyChargeFailure(current.status).paymentStatus;
      await adminClient.from("orders").update({ payment_status: status }).eq("id", order.id).eq("stripe_payment_intent_id", intentId);
      return json({ ok: false, code: "payment_needed", message: e instanceof Error ? e.message : "Card was declined" }, 402);
    }

    await adminClient.from("orders").update({ payment_status: "payment_needed" }).eq("id", order.id);
    return json({ ok: false, code: "payment_needed", message: "The card still needs attention." }, 402);
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});
