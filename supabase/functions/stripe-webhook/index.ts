import {
  livemodeMatchesKey,
  parseStripeClaim,
  queryData,
  webhookDelivery,
} from "../../../packages/utils/src/stripeEvents.ts";
import { decideSetupIntent, decideSucceededCharge, type ExpectedOrderPayment } from "../../../packages/utils/src/billing.ts";
import { stripe, cryptoProvider, adminClient } from "../_shared/clients.ts";
import { chargeView, setupView } from "../_shared/stripeView.ts";

// Stripe is the source of truth for settlement. The signature is checked
// first, before any event id is claimed. A succeeded PaymentIntent marks an
// order paid only when its id, amount received, currency, and customer match
// the row our server wrote before the customer paid. Metadata alone is not
// enough: a $1 charge cannot point itself at a different order.
//
// The event id is claimed as 'processing' and marked 'processed' only after
// the handler finishes. A retryable failure releases the lease so Stripe can
// deliver the same id again. A second delivery of a processed id does not
// run the handler.

Deno.serve(async (req) => {
  const signature = req.headers.get("stripe-signature");
  const secret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!signature || !secret) return new Response("Missing signature", { status: 400 });

  let event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      await req.text(), signature, secret, undefined, cryptoProvider,
    );
  } catch (e) {
    return new Response(`Signature verification failed: ${e instanceof Error ? e.message : e}`, { status: 400 });
  }

  const secretKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
  if (!livemodeMatchesKey(event.livemode === true, secretKey)) {
    return new Response("Livemode does not match the API key", { status: 400 });
  }

  try {
    const delivery = await webhookDelivery(event.id, event.type, stripeEventGate(), () => applyEvent(event));
    return jsonDelivery(delivery);
  } catch (e) {
    console.error("stripe webhook failed", event.id, e instanceof Error ? e.message : e);
    return jsonDelivery({ httpStatus: 500, applied: false, duplicate: false });
  }
});

function stripeEventGate() {
  return {
    async claim(eventId: string, eventType: string) {
      const { data, error } = await adminClient.rpc("claim_stripe_event", { p_id: eventId, p_type: eventType });
      if (error) throw new Error(error.message);
      return parseStripeClaim(data);
    },
    async complete(eventId: string, lease: string) {
      const { data, error } = await adminClient.rpc("complete_stripe_event", { p_id: eventId, p_lease: lease });
      if (error) throw new Error(error.message);
      return data === true;
    },
    async release(eventId: string, lease: string) {
      const { error } = await adminClient.rpc("release_stripe_event", { p_id: eventId, p_lease: lease });
      if (error) throw new Error(error.message);
    },
  };
}

function jsonDelivery(delivery: { httpStatus: 200 | 500; applied: boolean; duplicate: boolean }) {
  return new Response(JSON.stringify({
    received: true,
    applied: delivery.applied,
    duplicate: delivery.duplicate,
  }), {
    status: delivery.httpStatus,
    headers: { "Content-Type": "application/json" },
  });
}

async function applyEvent(event: { type: string; data: { object: unknown } }): Promise<{ ok: boolean; retry?: boolean }> {
  if (event.type === "setup_intent.succeeded") {
    const si = event.data.object as {
      id: string; status: string; customer: unknown; payment_method: unknown;
      metadata?: Record<string, string> | null;
    };
    const view = setupView(si);
    if (view.metadata.kind !== "laundry_setup" || !view.metadata.order_id) {
      return { ok: false };
    }
    const expected = await loadSetup(view.metadata.order_id);
    const decision = decideSetupIntent(view, expected);
    if (decision.action === "save" && expected) {
      const { error } = await adminClient.from("orders").update({
        stripe_payment_method_id: decision.paymentMethodId,
        payment_status: "method_saved",
      }).eq("id", expected.orderId).eq("user_id", expected.userId).neq("payment_status", "charged");
      if (error) {
        console.error("setup_intent save failed", error.message, si.id);
        return { ok: false, retry: true };
      }
      return { ok: true };
    }
    console.error("setup_intent not applied", decision.action === "reject" ? decision.reason : decision.action, si.id);
    return { ok: false };
  }

  if (event.type === "payment_intent.succeeded") {
    const pi = event.data.object as {
      id: string; amount: number; amount_received?: number | null; currency: string;
      customer: unknown; metadata?: Record<string, string> | null;
    };
    const view = chargeView(pi);
    const kind = view.metadata.kind || "bags";
    const applied = await settle(kind, view);
    if (!applied.ok) {
      console.error("payment_intent not applied", applied.reason, pi.id);
      if (applied.retry) return { ok: false, retry: true };
    }
    return { ok: applied.ok };
  }

  // Unknown types (refunds, failures, customer.created) are acknowledged and
  // recorded so Stripe does not retry them. They do not change an order.
  return { ok: false };
}

async function settle(
  kind: string,
  view: ReturnType<typeof chargeView>,
): Promise<{ ok: true } | { ok: false; reason: string; retry?: boolean }> {
  if (kind === "cart") {
    const retailId = (view.metadata.retail_order_id || "").trim();
    if (!retailId) return { ok: false, reason: "Missing retail order id" };
    const expected = await loadRetail(retailId);
    if (expected?.blocked) return { ok: false, reason: "Retail order is canceled" };
    const decision = decideSucceededCharge(view, expected);
    if (decision.action === "reject") return { ok: false, reason: decision.reason };
    if (decision.action === "already_settled") return { ok: true };
    if (expected && expected.status === "pending_payment") {
      const { error } = await adminClient.from("retail_orders")
        .update({ status: "paid", stripe_payment_intent_id: view.id })
        .eq("id", expected.orderId)
        .eq("status", "pending_payment");
      if (error) return { ok: false, reason: error.message, retry: true };
    }
    return { ok: true };
  }

  if (kind !== "bags" && kind !== "tip") return { ok: false, reason: "Unknown payment kind" };
  const orderId = (view.metadata.order_id || "").trim();
  if (!orderId) return { ok: false, reason: "Missing order id" };
  const expected = await loadLaundry(orderId, kind);
  const decision = decideSucceededCharge(view, expected);
  if (decision.action === "reject") return { ok: false, reason: decision.reason };
  if (decision.action === "already_settled") return { ok: true };
  if (!expected) return { ok: false, reason: "Order not found" };

  if (kind === "bags") {
    const { error } = await adminClient.from("orders").update({
      paid: true,
      payment_status: "charged",
      stripe_payment_intent_id: view.id,
    }).eq("id", expected.orderId).eq("stripe_payment_intent_id", view.id);
    if (error) return { ok: false, reason: error.message, retry: true };
  } else {
    const { error } = await adminClient.from("orders").update({
      tip_cents: expected.expectedAmountCents,
    }).eq("id", expected.orderId).eq("stripe_tip_payment_intent_id", view.id);
    if (error) return { ok: false, reason: error.message, retry: true };
  }
  return { ok: true };
}

async function customerFor(userId: string): Promise<string | null> {
  const data = queryData(
    await adminClient.from("profiles").select("stripe_customer_id").eq("id", userId).maybeSingle(),
  );
  return (data?.stripe_customer_id as string | null) ?? null;
}

async function loadLaundry(orderId: string, kind: string): Promise<ExpectedOrderPayment | null> {
  const order = queryData(await adminClient.from("orders").select(
    "id, user_id, amount_cents, stripe_payment_intent_id, stripe_tip_payment_intent_id, pending_tip_cents, paid, tip_cents",
  ).eq("id", orderId).maybeSingle());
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

async function loadRetail(orderId: string): Promise<(ExpectedOrderPayment & { status: string; blocked: boolean }) | null> {
  const order = queryData(await adminClient.from("retail_orders").select(
    "id, user_id, subtotal_cents, stripe_payment_intent_id, status",
  ).eq("id", orderId).maybeSingle());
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

async function loadSetup(orderId: string) {
  const order = queryData(await adminClient.from("orders").select(
    "id, user_id, payment_status, paid",
  ).eq("id", orderId).maybeSingle());
  if (!order) return null;
  return {
    orderId: order.id as string,
    userId: order.user_id as string,
    stripeCustomerId: await customerFor(order.user_id as string),
    alreadyCharged: order.paid === true || order.payment_status === "charged",
  };
}
