import { MIN_CHARGE_CENTS, quoteLaundryCharge } from "../../../packages/utils/src/billing.ts";
import { stripe, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { captureFunctionError } from "../_shared/sentry.ts";
import { authorizeWashhq } from "../_shared/staff.ts";
import { stripeIdOf } from "../_shared/stripeView.ts";

// WashHQ records the bags that actually went out and charges the saved card
// for the server-side ladder (plus rush and an allow-listed promo). Does not
// mark the order paid — the webhook does that after the PaymentIntent matches.
const MAX_BAGS = 40;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = await authorizeWashhq(req);
    if (!auth.ok) return auth.response;
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);

    const { orderId, bagCount } = await req.json();
    const count = Number(bagCount);
    if (!orderId || typeof orderId !== "string" || !Number.isInteger(count) || count < 1 || count > MAX_BAGS) {
      return json({ ok: false, message: "orderId and a bag count from 1 to 40 are required" }, 400);
    }

    const { data: order } = await adminClient.from("orders").select(
      "id, user_id, rush, promo_code, payment_status, stripe_payment_method_id, paid, amount_cents, stripe_payment_intent_id, bag_count",
    ).eq("id", orderId).maybeSingle();
    if (!order) return json({ ok: false, message: "Order not found" }, 404);
    if (order.paid === true || order.payment_status === "charged") {
      return json({
        ok: true,
        alreadyCharged: true,
        amountCents: order.amount_cents,
        bagCount: order.bag_count,
        message: "Order is already charged.",
      });
    }
    if (order.payment_status !== "method_saved" || !order.stripe_payment_method_id) {
      return json({ ok: false, message: "This order has no saved payment method yet" }, 409);
    }

    const quote = quoteLaundryCharge(count, order.rush === true, (order.promo_code as string | null) ?? null);
    if (quote.amountCents < MIN_CHARGE_CENTS) {
      return json({ ok: false, message: "Computed charge is below the minimum" }, 400);
    }

    const { data: profile } = await adminClient.from("profiles")
      .select("stripe_customer_id")
      .eq("id", order.user_id as string)
      .maybeSingle();
    const customerId = (profile?.stripe_customer_id as string | null) ?? null;
    if (!customerId) return json({ ok: false, message: "Customer has no Stripe profile" }, 409);

    const pm = await stripe.paymentMethods.retrieve(order.stripe_payment_method_id as string);
    if (stripeIdOf(pm.customer) !== customerId) {
      return json({ ok: false, message: "Saved card does not belong to this customer" }, 409);
    }

    if (order.stripe_payment_intent_id) {
      const existing = await stripe.paymentIntents.retrieve(order.stripe_payment_intent_id as string);
      if (existing.status === "succeeded") {
        if ((order.bag_count as number) !== count) {
          return json({
            ok: false,
            message: `Already charged for ${order.bag_count} bags. Refund that payment in Stripe before recounting.`,
          }, 409);
        }
        return json({ ok: true, alreadyCharged: true, amountCents: existing.amount, paymentIntentId: existing.id });
      }
      if (existing.status === "processing") {
        return json({ ok: true, pending: true, amountCents: existing.amount, paymentIntentId: existing.id });
      }
    }

    const intent = await stripe.paymentIntents.create({
      amount: quote.amountCents,
      currency: "usd",
      customer: customerId,
      payment_method: order.stripe_payment_method_id as string,
      payment_method_types: ["card"],
      metadata: {
        kind: "bags",
        order_id: order.id as string,
        user_id: order.user_id as string,
        bags: String(count),
        rush: String(order.rush === true),
        amount_cents: String(quote.amountCents),
      },
      description: `Rapidual laundry · ${count} bag(s)`,
    }, {
      idempotencyKey: `laundry-${order.id}-${count}-${order.rush === true ? "rush" : "std"}-${quote.promoCode ?? "none"}-${order.stripe_payment_method_id}`,
    });

    const perBag = quote.tierCents / 100;
    const { error: saveError } = await adminClient.from("orders").update({
      bag_count: count,
      per_bag_price: perBag,
      amount_cents: quote.amountCents,
      counted_at: new Date().toISOString(),
      stripe_payment_intent_id: intent.id,
      payment_status: "charging",
      paid: false,
    }).eq("id", order.id);
    if (saveError) return json({ ok: false, message: saveError.message }, 500);

    let confirmed;
    try {
      confirmed = await stripe.paymentIntents.confirm(intent.id, {
        payment_method: order.stripe_payment_method_id as string,
        off_session: true,
        error_on_requires_action: true,
      });
    } catch (e) {
      // Expected card declines return 402 below. Do not report them, and do not flush.
      const current = await stripe.paymentIntents.retrieve(intent.id);
      if (current.status === "succeeded" || current.status === "processing") {
        confirmed = current;
      } else {
        await adminClient.from("orders").update({ payment_status: "failed" }).eq("id", order.id).eq("stripe_payment_intent_id", intent.id);
        return json({
          ok: false,
          message: e instanceof Error ? e.message : "Card was declined",
          paymentIntentId: intent.id,
        }, 402);
      }
    }

    if (confirmed.status !== "succeeded" && confirmed.status !== "processing") {
      await adminClient.from("orders").update({ payment_status: "failed" }).eq("id", order.id).eq("stripe_payment_intent_id", intent.id);
      return json({
        ok: false,
        message: "The card needs to be updated before this pickup can be charged.",
        status: confirmed.status,
        paymentIntentId: intent.id,
      }, 402);
    }

    return json({
      ok: true,
      status: confirmed.status,
      amountCents: quote.amountCents,
      bagCount: count,
      paymentIntentId: intent.id,
      message: "Charge submitted. The order is marked paid when the webhook verifies the amount and customer.",
    });
  } catch (e) {
    await captureFunctionError(e, "stripe-record-bag-count");
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});
