import { handleStripeWebhook } from "../../../packages/utils/src/edge/handlers.ts";
import type { ExpectedOrderPayment, ExpectedSetup } from "../../../packages/utils/src/billing.ts";
import { stripe, cryptoProvider, adminClient } from "../_shared/clients.ts";

// Stripe is the source of truth for settlement. The signature is checked
// first. A succeeded PaymentIntent marks an order paid only when its id,
// amount received, currency, and customer match the row our server wrote
// before the customer paid. Metadata alone is not enough: a $1 charge cannot
// point itself at a different order.

Deno.serve(async (req) => {
  const result = await handleStripeWebhook(await req.text(), req.headers.get("stripe-signature"), {
    webhookSecret: Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? null,
    constructEvent: (rawBody, signature, secret) =>
      stripe.webhooks.constructEventAsync(rawBody, signature, secret, undefined, cryptoProvider) as never,
    loadSetup,
    saveSetup: async (orderId, userId, paymentMethodId) => {
      const { error } = await adminClient.from("orders").update({
        stripe_payment_method_id: paymentMethodId,
        payment_status: "method_saved",
      }).eq("id", orderId).eq("user_id", userId).neq("payment_status", "charged");
      return error?.message ?? null;
    },
    loadLaundry,
    markBagsPaid: async (orderId, paymentIntentId) => {
      const { error } = await adminClient.from("orders").update({
        paid: true,
        payment_status: "charged",
        stripe_payment_intent_id: paymentIntentId,
      }).eq("id", orderId).eq("stripe_payment_intent_id", paymentIntentId);
      return error?.message ?? null;
    },
    markTipPaid: async (orderId, paymentIntentId, tipCents) => {
      const { error } = await adminClient.from("orders").update({
        tip_cents: tipCents,
      }).eq("id", orderId).eq("stripe_tip_payment_intent_id", paymentIntentId);
      return error?.message ?? null;
    },
    loadRetail,
    markRetailPaid: async (orderId, paymentIntentId) => {
      const { error } = await adminClient.from("retail_orders")
        .update({ status: "paid", stripe_payment_intent_id: paymentIntentId })
        .eq("id", orderId)
        .eq("status", "pending_payment");
      return error?.message ?? null;
    },
  });
  if (result.text != null) return new Response(result.text, { status: result.status });
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: { "Content-Type": "application/json" },
  });
});

async function customerFor(userId: string): Promise<string | null> {
  const { data } = await adminClient.from("profiles").select("stripe_customer_id").eq("id", userId).maybeSingle();
  return (data?.stripe_customer_id as string | null) ?? null;
}

async function loadLaundry(orderId: string, kind: "bags" | "tip"): Promise<ExpectedOrderPayment | null> {
  const { data: order } = await adminClient.from("orders").select(
    "id, user_id, amount_cents, stripe_payment_intent_id, stripe_tip_payment_intent_id, pending_tip_cents, paid, tip_cents",
  ).eq("id", orderId).maybeSingle();
  if (!order) return null;
  const stripeCustomerId = await customerFor(order.user_id as string);
  if (kind === "tip") {
    const pending = order.pending_tip_cents as number;
    return {
      orderId: order.id as string,
      userId: order.user_id as string,
      expectedAmountCents: pending,
      paymentIntentId: (order.stripe_tip_payment_intent_id as string | null) ?? null,
      stripeCustomerId,
      alreadySettled: (order.tip_cents as number) === pending && pending >= 50,
    };
  }
  return {
    orderId: order.id as string,
    userId: order.user_id as string,
    expectedAmountCents: (order.amount_cents as number | null) ?? null,
    paymentIntentId: (order.stripe_payment_intent_id as string | null) ?? null,
    stripeCustomerId,
    alreadySettled: order.paid === true,
  };
}

async function loadRetail(orderId: string) {
  const { data: order } = await adminClient.from("retail_orders").select(
    "id, user_id, subtotal_cents, stripe_payment_intent_id, status",
  ).eq("id", orderId).maybeSingle();
  if (!order) return null;
  const status = order.status as string;
  return {
    orderId: order.id as string,
    userId: order.user_id as string,
    expectedAmountCents: order.subtotal_cents as number,
    paymentIntentId: (order.stripe_payment_intent_id as string | null) ?? null,
    stripeCustomerId: await customerFor(order.user_id as string),
    alreadySettled: status !== "pending_payment",
    status,
    blocked: status === "canceled",
  };
}

async function loadSetup(orderId: string): Promise<ExpectedSetup | null> {
  const { data: order } = await adminClient.from("orders").select(
    "id, user_id, payment_status, paid",
  ).eq("id", orderId).maybeSingle();
  if (!order) return null;
  return {
    orderId: order.id as string,
    userId: order.user_id as string,
    stripeCustomerId: await customerFor(order.user_id as string),
    alreadyCharged: order.paid === true || order.payment_status === "charged",
  };
}
