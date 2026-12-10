import { applyChargeFailure, laundryChargeIdempotencyKey, quoteLaundryCharge, secretsEqual } from "../../../packages/utils/src/billing.ts";
import { planLaundryRetry, readLaundryChargeGate, type LaundryChargeGate } from "../../../packages/utils/src/charges.ts";
import { stripe, userClient, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { stripeIdOf } from "../_shared/stripeView.ts";

// Customer retry after updating the card, and the scheduled retry batch.
// laundryChargeIdempotencyKey includes the payment method, so a new card is a
// new key. The open PaymentIntent is cancelled before that new one is created.
// prepare_laundry_charge locks the row and refuses when paid is already true,
// so two PaymentIntents cannot both succeed for one counted order.
//
// The cron caller sends x-retry-secret. That value is LAUNDRY_RETRY_SECRET on
// the function and the secret column in private.laundry_retry. It is not in git.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);
    const body = await readJson(req);
    const batch = secretsEqual(req.headers.get("x-retry-secret"), Deno.env.get("LAUNDRY_RETRY_SECRET"));

    if (body.runDue === true) {
      if (!batch) return json({ ok: false, message: "Not authenticated" }, 401);
      const claimed = await runDueRetries();
      return json({ ok: true, claimed });
    }

    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    if (!orderId) return json({ ok: false, message: "Missing orderId" }, 400);

    let userId: string | null = null;
    if (!batch) {
      const { data: { user } } = await userClient(req).auth.getUser();
      if (!user) return json({ ok: false, message: "Not authenticated" }, 401);
      userId = user.id;
    }

    const result = await retryOrder(orderId, userId, body.cardUpdated === true);
    return json(result.body, result.status);
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});

async function runDueRetries(): Promise<number> {
  let claimed = 0;
  for (let i = 0; i < 50; i += 1) {
    const { data, error } = await adminClient.rpc("claim_due_laundry_retry");
    if (error) break;
    const row = readClaim(data);
    if (!row) break;
    claimed += 1;
    try {
      await retryOrder(row.orderId, null, false);
    } catch {
      // The slot is already claimed. The next offset is the following retry.
    }
  }
  return claimed;
}

async function retryOrder(
  orderId: string,
  userId: string | null,
  cardUpdated: boolean,
): Promise<{ status: number; body: Record<string, unknown> }> {
  let query = adminClient.from("orders").select(
    "id, user_id, rush, promo_code, payment_status, stripe_payment_method_id, paid, amount_cents, stripe_payment_intent_id, bag_count, counted_at",
  ).eq("id", orderId);
  if (userId) query = query.eq("user_id", userId);
  const { data: order } = await query.maybeSingle();
  if (!order) return { status: 404, body: { ok: false, message: "Order not found" } };
  if (order.paid === true || order.payment_status === "charged") {
    return { status: 200, body: { ok: true, alreadyCharged: true, message: "This order is already paid." } };
  }
  if (order.payment_status !== "payment_needed" || !order.counted_at || !order.stripe_payment_method_id) {
    return { status: 409, body: { ok: false, message: "This order is not waiting on a card." } };
  }
  const amountCents = order.amount_cents as number;
  const count = order.bag_count as number;
  if (!Number.isInteger(amountCents) || !Number.isInteger(count)) {
    return { status: 409, body: { ok: false, message: "This order has no counted charge." } };
  }

  const { data: profile } = await adminClient.from("profiles").select("stripe_customer_id").eq("id", order.user_id as string).maybeSingle();
  const customerId = (profile?.stripe_customer_id as string | null) ?? null;
  if (!customerId) return { status: 409, body: { ok: false, message: "Customer has no Stripe profile" } };
  const paymentMethodId = order.stripe_payment_method_id as string;
  const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
  if (stripeIdOf(pm.customer) !== customerId) {
    return { status: 409, body: { ok: false, message: "Saved card does not belong to this customer" } };
  }

  let existing: { id: string; status: string; amount: number } | null = null;
  const storedId = order.stripe_payment_intent_id as string | null;
  if (storedId) {
    const loaded = await stripe.paymentIntents.retrieve(storedId);
    existing = { id: loaded.id, status: loaded.status, amount: loaded.amount };
  }
  const quote = quoteLaundryCharge(count, (order.promo_code as string | null) ?? null);
  const plan = planLaundryRetry({
    orderId: order.id as string,
    bagCount: count,
    amountCents,
    promoCode: quote.promoCode,
    paymentMethodId,
    rush: order.rush === true,
    storedBagCount: count,
    paid: false,
    existing,
    cardUpdated,
  });
  if (plan.action === "already_charged" || plan.action === "pending") {
    return { status: 200, body: { ok: true, alreadyCharged: plan.action === "already_charged", paymentIntentId: plan.paymentIntentId } };
  }
  if (plan.action === "needs_authentication") {
    return {
      status: 402,
      body: { ok: false, code: "authentication_required", paymentIntentId: plan.paymentIntentId, message: "The bank needs to verify this card." },
    };
  }
  if (plan.action === "reject_recount") return { status: 409, body: { ok: false, message: plan.message } };

  const claim = await claimLaundryPayment(order.id as string, amountCents, count);
  if (!claim) return { status: 503, body: { ok: false, message: "Could not claim the charge" } };
  if (claim.action === "missing") return { status: 404, body: { ok: false, message: "Order not found" } };
  if (claim.action === "already_paid") {
    return { status: 200, body: { ok: true, alreadyCharged: true, paymentIntentId: claim.paymentIntentId, message: "This order is already paid." } };
  }
  if (claim.action === "in_flight" && plan.action === "create") {
    return { status: 409, body: { ok: false, paymentIntentId: claim.paymentIntentId, message: "A charge for this order is already in progress." } };
  }

  const gate = await prepareCharge(order.id as string);
  if ("error" in gate) return { status: 503, body: { ok: false, message: gate.error } };
  if (!gate.allowed) {
    if (gate.reason === "already_paid") {
      return { status: 200, body: { ok: true, alreadyCharged: true, paymentIntentId: gate.paymentIntentId, message: "This order is already paid." } };
    }
    return { status: 409, body: { ok: false, message: "A charge for this order is already in progress." } };
  }

  let intentId = plan.action === "confirm_existing" ? plan.paymentIntentId : "";
  let createdNew = false;
  if (plan.action === "create") {
    const cancelId = plan.cancelPaymentIntentId ?? gate.cancelIntentId;
    if (cancelId) {
      const canceled = await cancelIfOpen(cancelId);
      if (canceled === "succeeded") {
        await releaseCharge(order.id as string, gate.token);
        return { status: 200, body: { ok: true, alreadyCharged: true, paymentIntentId: cancelId, message: "This order is already paid." } };
      }
      if (canceled !== "canceled") {
        await releaseCharge(order.id as string, gate.token);
        return { status: 409, body: { ok: false, message: "The previous charge is still open." } };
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
        user_id: order.user_id as string,
        bags: String(count),
        amount_cents: String(amountCents),
      },
      description: `Rapidual laundry · ${count} bag(s)`,
    }, {
      idempotencyKey: laundryChargeIdempotencyKey({
        orderId: order.id as string,
        paymentId: claim.paymentId,
      }),
    });
    intentId = created.id;
    createdNew = true;
  }

  if (claim.paymentId && claim.action === "claimed") await attachLaundryPayment(claim.paymentId, intentId);
  const committed = await commitCharge(order.id as string, gate.token, intentId);
  if (!committed?.allowed) {
    if (createdNew) await cancelIfOpen(intentId);
    if (committed?.reason === "already_paid") {
      return { status: 200, body: { ok: true, alreadyCharged: true, paymentIntentId: committed.paymentIntentId, message: "This order is already paid." } };
    }
    return { status: 409, body: { ok: false, message: "This order already has a charge in progress." } };
  }

  try {
    const confirmed = await stripe.paymentIntents.confirm(intentId, {
      payment_method: paymentMethodId,
      off_session: true,
      error_on_requires_action: true,
    });
    if (confirmed.status === "succeeded" || confirmed.status === "processing") {
      if (confirmed.status === "succeeded" && claim.paymentId) {
        await adminClient.rpc("finish_laundry_payment", { p_payment: claim.paymentId, p_status: "succeeded" });
      }
      return { status: 200, body: { ok: true, status: confirmed.status, paymentIntentId: intentId, message: "Card updated. We'll retry this charge." } };
    }
  } catch (e) {
    const current = await stripe.paymentIntents.retrieve(intentId);
    if (current.status === "succeeded" || current.status === "processing") {
      return { status: 200, body: { ok: true, status: current.status, paymentIntentId: intentId } };
    }
    const status = applyChargeFailure(current.status).paymentStatus;
    await adminClient.from("orders").update({ payment_status: status }).eq("id", order.id).eq("stripe_payment_intent_id", intentId);
    if (claim.paymentId) await adminClient.rpc("finish_laundry_payment", { p_payment: claim.paymentId, p_status: "failed" });
    return { status: 402, body: { ok: false, code: "payment_needed", message: e instanceof Error ? e.message : "Card was declined" } };
  }

  await adminClient.from("orders").update({ payment_status: "payment_needed" }).eq("id", order.id);
  if (claim.paymentId) await adminClient.rpc("finish_laundry_payment", { p_payment: claim.paymentId, p_status: "failed" });
  return { status: 402, body: { ok: false, code: "payment_needed", message: "The card still needs attention." } };
}

async function claimLaundryPayment(orderId: string, amountCents: number, bagCount: number): Promise<{
  action: "claimed" | "in_flight" | "already_paid" | "missing";
  paymentId: string | null;
  paymentIntentId: string | null;
} | null> {
  const { data, error } = await adminClient.rpc("claim_laundry_payment", {
    p_order: orderId,
    p_amount: amountCents,
    p_bags: bagCount,
  });
  if (error || !data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  const action = row.action;
  if (action !== "claimed" && action !== "in_flight" && action !== "already_paid" && action !== "missing") return null;
  return {
    action,
    paymentId: typeof row.payment_id === "string" ? row.payment_id : null,
    paymentIntentId: typeof row.payment_intent_id === "string" ? row.payment_intent_id : null,
  };
}

async function attachLaundryPayment(paymentId: string, intentId: string): Promise<void> {
  await adminClient.rpc("attach_laundry_payment_intent", { p_payment: paymentId, p_intent: intentId });
}

async function prepareCharge(orderId: string): Promise<LaundryChargeGate | { error: string }> {
  const { data, error } = await adminClient.rpc("prepare_laundry_charge", { p_order: orderId });
  if (error) return { error: error.message };
  return readLaundryChargeGate(data) ?? { error: "Could not lock the order" };
}

async function commitCharge(orderId: string, token: string | null, intentId: string): Promise<LaundryChargeGate | null> {
  const { data, error } = await adminClient.rpc("commit_laundry_charge_intent", {
    p_order: orderId,
    p_token: token,
    p_intent: intentId,
  });
  if (error) return null;
  return readLaundryChargeGate(data);
}

async function releaseCharge(orderId: string, token: string | null): Promise<void> {
  if (!token) return;
  await adminClient.rpc("release_laundry_charge", { p_order: orderId, p_token: token });
}

async function cancelIfOpen(id: string): Promise<"canceled" | "succeeded" | "open"> {
  try {
    const canceled = await stripe.paymentIntents.cancel(id);
    if (canceled.status === "canceled") return "canceled";
    if (canceled.status === "succeeded") return "succeeded";
  } catch {
    // A success that landed during cancel is read below.
  }
  try {
    const current = await stripe.paymentIntents.retrieve(id);
    if (current.status === "succeeded") return "succeeded";
    if (current.status === "canceled") return "canceled";
  } catch {
    return "open";
  }
  return "open";
}

function readClaim(data: unknown): { orderId: string } | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const orderId = (row as Record<string, unknown>).order_id;
  return typeof orderId === "string" ? { orderId } : null;
}

async function readJson(req: Request): Promise<{ orderId?: string; cardUpdated?: boolean; runDue?: boolean }> {
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object") return {};
    const row = parsed as Record<string, unknown>;
    return {
      orderId: typeof row.orderId === "string" ? row.orderId : undefined,
      cardUpdated: row.cardUpdated === true,
      runDue: row.runDue === true,
    };
  } catch {
    return {};
  }
}
