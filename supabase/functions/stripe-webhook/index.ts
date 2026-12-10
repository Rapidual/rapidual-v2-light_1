import { decideSetupIntent, decideSucceededCharge, type ExpectedOrderPayment } from "../../../packages/utils/src/billing.ts";
import { notifyCountedCharge, postCustomerPush } from "../../../packages/utils/src/charges.ts";
import { stripe, cryptoProvider, adminClient } from "../_shared/clients.ts";
import { chargeView, setupView } from "../_shared/stripeView.ts";

// Stripe is the source of truth for settlement. The signature is checked
// first. A succeeded PaymentIntent marks an order paid only when its id,
// amount received, currency, and customer match the row our server wrote
// before the customer paid. Metadata alone is not enough: a $1 charge cannot
// point itself at a different order.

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

  if (event.type === "setup_intent.succeeded") {
    const si = event.data.object as {
      id: string; status: string; customer: unknown; payment_method: unknown;
      metadata?: Record<string, string> | null;
    };
    const view = setupView(si);
    if (view.metadata.kind !== "laundry_setup" || !view.metadata.order_id) {
      return jsonReceived(false);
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
        return new Response(JSON.stringify({ received: true, applied: false }), { status: 500, headers: { "Content-Type": "application/json" } });
      }
      return jsonReceived(true);
    }
    console.error("setup_intent not applied", decision.action === "reject" ? decision.reason : decision.action, si.id);
    return jsonReceived(false);
  }

  if (event.type === "payment_intent.payment_failed" || event.type === "payment_intent.canceled") {
    const pi = event.data.object as { id: string; metadata?: Record<string, string> | null };
    const applied = await markTipFailed(pi);
    return jsonReceived(applied);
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
      if (applied.retry) {
        return new Response(JSON.stringify({ received: true, applied: false }), { status: 500, headers: { "Content-Type": "application/json" } });
      }
    }
    return jsonReceived(applied.ok);
  }

  return jsonReceived(false);
});

function jsonReceived(applied: boolean) {
  return new Response(JSON.stringify({ received: true, applied }), {
    headers: { "Content-Type": "application/json" },
  });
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
  if (!expected) return { ok: false, reason: "Order not found" };

  if (kind === "bags") {
    const { data: updated, error } = await adminClient.from("orders").update({
      paid: true,
      payment_status: "charged",
      stripe_payment_intent_id: view.id,
    }).eq("id", expected.orderId).eq("stripe_payment_intent_id", view.id).eq("paid", false)
      .select("user_id, bag_count, estimated_bag_count, amount_cents, scheduled_for, stripe_payment_method_id");
    if (error) return { ok: false, reason: error.message, retry: true };
    const row = Array.isArray(updated) ? updated[0] : null;
    if (row && typeof row.user_id === "string" && typeof row.bag_count === "number" && typeof row.amount_cents === "number") {
      // Push failure must not fail the charge or make Stripe retry the event.
      const card = await loadPushCard(typeof row.stripe_payment_method_id === "string" ? row.stripe_payment_method_id : "");
      await notifyCountedCharge(
        {
          transitioned: true,
          userId: row.user_id,
          orderId: expected.orderId,
          bagCount: row.bag_count,
          bookedBagCount: typeof row.estimated_bag_count === "number" ? row.estimated_bag_count : null,
          amountCents: row.amount_cents,
          brand: card?.brand ?? "",
          last4: card?.last4 ?? "",
          scheduledFor: typeof row.scheduled_for === "string" ? row.scheduled_for : "",
        },
        (payload) => postCustomerPush(fetch, {
          supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
          pushSecret: Deno.env.get("PUSH_FN_SECRET"),
        }, payload),
      );
    }
  } else {
    const { error } = await adminClient.from("orders").update({
      tip_cents: expected.expectedAmountCents,
      tip_status: "charged",
      tip_charged_at: new Date().toISOString(),
    }).eq("id", expected.orderId).eq("stripe_tip_payment_intent_id", view.id).neq("tip_status", "charged");
    if (error) return { ok: false, reason: error.message, retry: true };
  }
  return { ok: true };
}

async function markTipFailed(pi: { id: string; metadata?: Record<string, string> | null }): Promise<boolean> {
  if (pi.metadata?.kind !== "tip") return false;
  const orderId = (pi.metadata.order_id || "").trim();
  if (!orderId) return false;
  const { error } = await adminClient.from("orders").update({ tip_status: "failed" })
    .eq("id", orderId)
    .eq("stripe_tip_payment_intent_id", pi.id)
    .eq("tip_status", "pending");
  return !error;
}

async function loadPushCard(paymentMethodId: string): Promise<{ brand: string; last4: string } | null> {
  if (!paymentMethodId) return null;
  try {
    const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
    const brand = pm.card?.brand ?? "";
    const last4 = pm.card?.last4 ?? "";
    if (!brand || !last4) return null;
    return { brand, last4 };
  } catch {
    return null;
  }
}

async function customerFor(userId: string): Promise<string | null> {
  const { data } = await adminClient.from("profiles").select("stripe_customer_id").eq("id", userId).maybeSingle();
  return (data?.stripe_customer_id as string | null) ?? null;
}

async function loadLaundry(orderId: string, kind: string): Promise<ExpectedOrderPayment | null> {
  const { data: order } = await adminClient.from("orders").select(
    "id, user_id, amount_cents, stripe_payment_intent_id, stripe_tip_payment_intent_id, pending_tip_cents, paid, tip_cents, tip_status",
  ).eq("id", orderId).maybeSingle();
  if (!order) return null;
  const stripeCustomerId = await customerFor(order.user_id as string);
  if (kind === "tip") {
    const pending = order.pending_tip_cents as number;
    const charged = order.tip_status === "charged" && (order.tip_cents as number) === pending && pending >= 50;
    return {
      orderId: order.id as string,
      userId: order.user_id as string,
      expectedAmountCents: pending,
      paymentIntentId: (order.stripe_tip_payment_intent_id as string | null) ?? null,
      stripeCustomerId,
      alreadySettled: charged,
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

async function loadSetup(orderId: string) {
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
