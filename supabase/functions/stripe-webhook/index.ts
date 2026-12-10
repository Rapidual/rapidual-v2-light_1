import {
  livemodeMatchesKey,
  parseStripeClaim,
  queryData,
  webhookDelivery,
} from "../../../packages/utils/src/stripeEvents.ts";
import { decideSetupIntent, decideSucceededCharge, type ExpectedOrderPayment } from "../../../packages/utils/src/billing.ts";
import { notifyCountedCharge, postCustomerPush } from "../../../packages/utils/src/charges.ts";
import { stripe, cryptoProvider, adminClient } from "../_shared/clients.ts";
import { chargeView, setupView } from "../_shared/stripeView.ts";

// Built on the webhook idempotency in PR #6. The signature is checked first,
// then the event id is claimed. A database error releases the claim and
// returns 500 so Stripe delivers the same id again. The row is marked
// processed only after the handler succeeds.
//
// A card update does not clear payment_needed. Only a succeeded bag charge does.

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
    if (view.metadata.kind !== "laundry_setup" || !view.metadata.order_id) return { ok: false };
    const expected = await loadSetup(view.metadata.order_id);
    const decision = decideSetupIntent(view, expected);
    if (decision.action === "save" && expected) {
      const patch: { stripe_payment_method_id: string; payment_status?: "method_saved" } = {
        stripe_payment_method_id: decision.paymentMethodId,
      };
      // payment_needed stays until a bag charge succeeds. Saving a card must not clear it.
      if (expected.paymentStatus !== "payment_needed") patch.payment_status = "method_saved";
      const { error } = await adminClient.from("orders").update(patch)
        .eq("id", expected.orderId)
        .eq("user_id", expected.userId)
        .neq("payment_status", "charged");
      if (error) return { ok: false, retry: true };
      return { ok: true };
    }
    return { ok: false };
  }

  if (event.type === "payment_intent.payment_failed" || event.type === "payment_intent.canceled") {
    const pi = event.data.object as { id: string; metadata?: Record<string, string> | null };
    const failed = await markTipFailed(pi);
    if (failed.retry) return { ok: false, retry: true };
    return { ok: failed.applied };
  }

  if (event.type === "payment_intent.succeeded") {
    const pi = event.data.object as {
      id: string; amount: number; amount_received?: number | null; currency: string;
      customer: unknown; metadata?: Record<string, string> | null;
    };
    const view = chargeView(pi);
    const kind = view.metadata.kind || "bags";
    return settle(kind, view);
  }

  return { ok: false };
}

async function settle(
  kind: string,
  view: ReturnType<typeof chargeView>,
): Promise<{ ok: boolean; retry?: boolean }> {
  if (kind === "cart") {
    const retailId = (view.metadata.retail_order_id || "").trim();
    if (!retailId) return { ok: false };
    const expected = await loadRetail(retailId);
    if (expected?.blocked) return { ok: false };
    const decision = decideSucceededCharge(view, expected);
    if (decision.action === "reject") return { ok: false };
    if (decision.action === "already_settled") return { ok: true };
    if (expected && expected.status === "pending_payment") {
      const { error } = await adminClient.from("retail_orders")
        .update({ status: "paid", stripe_payment_intent_id: view.id })
        .eq("id", expected.orderId)
        .eq("status", "pending_payment");
      if (error) return { ok: false, retry: true };
    }
    return { ok: true };
  }

  if (kind !== "bags" && kind !== "tip") return { ok: false };
  const orderId = (view.metadata.order_id || "").trim();
  if (!orderId) return { ok: false };
  const expected = await loadLaundry(orderId, kind);
  const decision = decideSucceededCharge(view, expected);
  if (decision.action === "reject") return { ok: false };
  if (decision.action === "already_settled") return { ok: true };
  if (!expected) return { ok: false };

  if (kind === "bags") {
    const { data: updated, error } = await adminClient.from("orders").update({
      paid: true,
      payment_status: "charged",
      stripe_payment_intent_id: view.id,
    }).eq("id", expected.orderId).eq("stripe_payment_intent_id", view.id).eq("paid", false)
      .select("user_id, bag_count, estimated_bag_count, amount_cents, scheduled_for, stripe_payment_method_id");
    if (error) return { ok: false, retry: true };
    const marked = await adminClient.from("payments").update({ status: "succeeded" })
      .eq("order_id", expected.orderId)
      .eq("stripe_payment_intent_id", view.id)
      .eq("status", "processing");
    if (marked.error) return { ok: false, retry: true };
    const row = Array.isArray(updated) ? updated[0] : null;
    if (row && typeof row.user_id === "string" && typeof row.bag_count === "number" && typeof row.amount_cents === "number") {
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
    return { ok: true };
  }

  const { error } = await adminClient.from("orders").update({
    tip_cents: expected.expectedAmountCents,
    tip_status: "charged",
    tip_charged_at: new Date().toISOString(),
  }).eq("id", expected.orderId).eq("stripe_tip_payment_intent_id", view.id).neq("tip_status", "charged");
  if (error) return { ok: false, retry: true };
  return { ok: true };
}

async function markTipFailed(pi: { id: string; metadata?: Record<string, string> | null }): Promise<{ applied: boolean; retry: boolean }> {
  if (pi.metadata?.kind !== "tip") return { applied: false, retry: false };
  const orderId = (pi.metadata.order_id || "").trim();
  if (!orderId) return { applied: false, retry: false };
  const { error } = await adminClient.from("orders").update({ tip_status: "failed" })
    .eq("id", orderId)
    .eq("stripe_tip_payment_intent_id", pi.id)
    .eq("tip_status", "pending");
  if (error) return { applied: false, retry: true };
  return { applied: true, retry: false };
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
  const data = queryData(
    await adminClient.from("profiles").select("stripe_customer_id").eq("id", userId).maybeSingle(),
  );
  return (data?.stripe_customer_id as string | null) ?? null;
}

async function loadLaundry(orderId: string, kind: string): Promise<ExpectedOrderPayment | null> {
  const order = queryData(await adminClient.from("orders").select(
    "id, user_id, amount_cents, stripe_payment_intent_id, stripe_tip_payment_intent_id, pending_tip_cents, paid, tip_cents, tip_status",
  ).eq("id", orderId).maybeSingle());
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
    paymentStatus: order.payment_status as string,
    alreadyCharged: order.paid === true || order.payment_status === "charged",
  };
}
