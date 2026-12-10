import { MIN_CHARGE_CENTS, applyChargeFailure, laundryChargeIdempotencyKey, quoteLaundryCharge } from "../../../packages/utils/src/billing.ts";
import { classifyStripeTipError, paymentNeededNotice, planBagCharge, postCustomerPush, readLaundryChargeGate, type LaundryChargeGate } from "../../../packages/utils/src/charges.ts";
import { stripe, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeWashhq } from "../_shared/staff.ts";
import { stripeIdOf } from "../_shared/stripeView.ts";

// WashHQ records the bags that actually went out and charges the saved card
// for the server-side ladder (plus an allow-listed promo). Does not mark the
// order paid — the webhook does that after the PaymentIntent matches.
// An open PaymentIntent is reused when the amount still matches, and cancelled
// before a recount creates a replacement, so two intents cannot both capture.
const MAX_BAGS = 40;

interface IntentSnapshot {
  id: string;
  status: string;
  amount: number;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = await authorizeWashhq(req);
    if (!auth.ok) return auth.response;
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);

    const body = await readJson(req);
    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    const count = Number(body.bagCount);
    if (!orderId || !Number.isInteger(count) || count < 1 || count > MAX_BAGS) {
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
    if (order.payment_status === "payment_needed" && order.bag_count === count) {
      return json({
        ok: false,
        code: "payment_needed",
        countSaved: true,
        amountCents: order.amount_cents,
        message: "Count saved. The card was not charged. Bags can still be returned.",
      }, 402);
    }
    const canCharge = order.payment_status === "method_saved"
      || order.payment_status === "payment_needed"
      || order.payment_status === "failed"
      || order.payment_status === "charging";
    if (!canCharge || !order.stripe_payment_method_id) {
      return json({ ok: false, message: "This order has no saved payment method yet" }, 409);
    }

    const promoCode = (order.promo_code as string | null) ?? null;
    const quote = quoteLaundryCharge(count, promoCode);
    if (quote.amountCents < MIN_CHARGE_CENTS) {
      return json({ ok: false, message: "Computed charge is below the minimum" }, 400);
    }

    const { data: profile } = await adminClient.from("profiles")
      .select("stripe_customer_id")
      .eq("id", order.user_id as string)
      .maybeSingle();
    const customerId = (profile?.stripe_customer_id as string | null) ?? null;
    if (!customerId) return json({ ok: false, message: "Customer has no Stripe profile" }, 409);

    const paymentMethodId = order.stripe_payment_method_id as string;
    const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
    if (stripeIdOf(pm.customer) !== customerId) {
      return json({ ok: false, message: "Saved card does not belong to this customer" }, 409);
    }

    let existing: IntentSnapshot | null = null;
    const storedIntentId = (order.stripe_payment_intent_id as string | null) ?? null;
    if (storedIntentId) {
      existing = await loadIntent(storedIntentId);
      if (!existing) return json({ ok: false, message: "Could not read the existing charge" }, 503);
    }

    const plan = planBagCharge({
      orderId: order.id as string,
      bagCount: count,
      amountCents: quote.amountCents,
      promoCode: quote.promoCode,
      paymentMethodId,
      rush: order.rush === true,
      storedBagCount: typeof order.bag_count === "number" ? order.bag_count : null,
      paid: false,
      existing,
    });

    if (plan.action === "already_charged") {
      return json({
        ok: true,
        alreadyCharged: true,
        amountCents: plan.amountCents,
        bagCount: order.bag_count,
        paymentIntentId: plan.paymentIntentId,
      });
    }
    if (plan.action === "pending") {
      return json({ ok: true, pending: true, amountCents: plan.amountCents, paymentIntentId: plan.paymentIntentId });
    }
    if (plan.action === "reject_recount") return json({ ok: false, message: plan.message }, 409);

    const claim = await claimLaundryPayment(order.id as string, quote.amountCents, count);
    if (!claim) return json({ ok: false, message: "Could not claim the charge" }, 503);
    if (claim.action === "missing") return json({ ok: false, message: "Order not found" }, 404);
    if (claim.action === "already_paid" || claim.action === "in_flight") {
      return json({
        ok: claim.action === "already_paid",
        alreadyCharged: claim.action === "already_paid",
        pending: claim.action === "in_flight",
        paymentIntentId: claim.paymentIntentId,
        message: claim.action === "in_flight"
          ? "A charge for this count is already in progress."
          : "Order is already charged.",
      }, claim.action === "in_flight" ? 409 : 200);
    }

    const gate = await prepareCharge(order.id as string);
    if ("error" in gate) return json({ ok: false, message: gate.error }, 503);
    if (!gate.allowed) {
      if (gate.reason === "already_paid") {
        return json({
          ok: true,
          alreadyCharged: true,
          paymentIntentId: gate.paymentIntentId,
          message: "Order is already charged.",
        });
      }
      return json({ ok: false, message: "A charge for this order is already in progress." }, 409);
    }

    let intentId = plan.action === "confirm_existing" ? plan.paymentIntentId : "";
    let createdNew = false;

    if (plan.action === "create") {
      const cancelId = plan.cancelPaymentIntentId ?? gate.cancelIntentId;
      if (cancelId) {
        const canceled = await cancelIfOpen(cancelId);
        if (canceled === "succeeded") {
          await releaseCharge(order.id as string, gate.token);
          return json({
            ok: false,
            message: `Already charged for ${order.bag_count} bags. Refund that payment in Stripe before recounting.`,
          }, 409);
        }
        if (canceled === "processing") {
          await releaseCharge(order.id as string, gate.token);
          return json({ ok: true, pending: true, paymentIntentId: cancelId });
        }
        if (canceled !== "canceled") {
          await releaseCharge(order.id as string, gate.token);
          return json({ ok: false, message: "The previous charge is still open. Try again before recounting." }, 409);
        }
      }

      const created = viewIntent(await stripe.paymentIntents.create({
        amount: quote.amountCents,
        currency: "usd",
        customer: customerId,
        payment_method: paymentMethodId,
        payment_method_types: ["card"],
        metadata: {
          kind: "bags",
          order_id: order.id as string,
          user_id: order.user_id as string,
          bags: String(count),
          amount_cents: String(quote.amountCents),
        },
        description: `Rapidual laundry · ${count} bag(s)`,
      }, {
        idempotencyKey: laundryChargeIdempotencyKey({
          orderId: order.id as string,
          paymentId: claim.paymentId,
        }),
      }));
      intentId = created.id;
      createdNew = true;
    }

    if (claim.paymentId) await attachLaundryPayment(claim.paymentId, intentId);
    const committed = await commitCharge(order.id as string, gate.token, intentId);
    if (!committed?.allowed) {
      if (createdNew) await cancelIfOpen(intentId);
      if (committed?.reason === "already_paid") {
        return json({ ok: true, alreadyCharged: true, paymentIntentId: committed.paymentIntentId, message: "Order is already charged." });
      }
      return json({ ok: false, message: "This order already has a charge in progress." }, 409);
    }

    const perBag = quote.tierCents / 100;
    const { error: saveError } = await adminClient.from("orders").update({
      bag_count: count,
      per_bag_price: perBag,
      amount_cents: quote.amountCents,
      counted_at: new Date().toISOString(),
      stripe_payment_intent_id: intentId,
      payment_status: "charging",
      paid: false,
    }).eq("id", order.id);
    if (saveError) return json({ ok: false, message: saveError.message }, 500);

    let confirmed: IntentSnapshot | null = null;
    try {
      confirmed = viewIntent(await stripe.paymentIntents.confirm(intentId, {
        payment_method: paymentMethodId,
        off_session: true,
        error_on_requires_action: true,
      }));
    } catch (e) {
      const current = await loadIntent(intentId);
      if (current && (current.status === "succeeded" || current.status === "processing")) {
        confirmed = current;
      } else {
        const failure = applyChargeFailure(current?.status ?? "requires_payment_method");
        const needsAction = current?.status === "requires_action" || classifyStripeTipError(readCardError(e)) === "authentication_required";
        await markUnpaid(order.id as string, intentId, failure.paymentStatus);
        if (!needsAction && claim.paymentId) await finishLaundryPayment(claim.paymentId, "failed");
        await notifyPaymentNeeded(order.user_id as string, order.id as string, quote.amountCents, paymentMethodId);
        return json({
          ok: false,
          code: needsAction ? "authentication_required" : "payment_needed",
          countSaved: true,
          message: needsAction
            ? "Count saved. The bank needs to verify the card. Bags can still be returned."
            : "Count saved. The card was not charged. Bags can still be returned.",
          paymentIntentId: intentId,
        }, 402);
      }
    }

    if (!confirmed || (confirmed.status !== "succeeded" && confirmed.status !== "processing")) {
      const failure = applyChargeFailure(confirmed?.status ?? "requires_payment_method");
      const needsAction = confirmed?.status === "requires_action";
      await markUnpaid(order.id as string, intentId, failure.paymentStatus);
      if (!needsAction && claim.paymentId) await finishLaundryPayment(claim.paymentId, "failed");
      await notifyPaymentNeeded(order.user_id as string, order.id as string, quote.amountCents, paymentMethodId);
      return json({
        ok: false,
        code: needsAction ? "authentication_required" : "payment_needed",
        countSaved: true,
        message: "Count saved. The card was not charged. Bags can still be returned.",
        status: confirmed?.status,
        paymentIntentId: intentId,
      }, 402);
    }

    if (confirmed.status === "succeeded" && claim.paymentId) {
      await finishLaundryPayment(claim.paymentId, "succeeded");
    }
    return json({
      ok: true,
      status: confirmed.status,
      amountCents: quote.amountCents,
      bagCount: count,
      paymentIntentId: intentId,
      message: "Charge submitted. The order is marked paid when the webhook verifies the amount and customer.",
    });
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});

async function markUnpaid(orderId: string, intentId: string, paymentStatus: "payment_needed" | "charging"): Promise<void> {
  await adminClient.from("orders").update({
    payment_status: paymentStatus,
    payment_failed_at: new Date().toISOString(),
  }).eq("id", orderId).eq("stripe_payment_intent_id", intentId).is("payment_failed_at", null);
  await adminClient.from("orders").update({
    payment_status: paymentStatus,
  }).eq("id", orderId).eq("stripe_payment_intent_id", intentId);
}

async function notifyPaymentNeeded(userId: string, orderId: string, amountCents: number, paymentMethodId: string): Promise<void> {
  const card = await loadCard(paymentMethodId);
  if (!card) return;
  const notice = paymentNeededNotice({ orderId, amountCents, brand: card.brand, last4: card.last4 });
  if (!notice) return;
  await postCustomerPush(fetch, {
    supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
    pushSecret: Deno.env.get("PUSH_FN_SECRET"),
  }, { userId, title: notice.title, body: notice.body, url: notice.url });
}

async function loadCard(paymentMethodId: string): Promise<{ brand: string; last4: string } | null> {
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

interface LaundryPaymentClaim {
  action: "claimed" | "in_flight" | "already_paid" | "missing";
  paymentId: string | null;
  paymentIntentId: string | null;
}

function readLaundryPaymentClaim(data: unknown): LaundryPaymentClaim | null {
  if (!data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  const action = row.action;
  if (action !== "claimed" && action !== "in_flight" && action !== "already_paid" && action !== "missing") return null;
  return {
    action,
    paymentId: typeof row.payment_id === "string" ? row.payment_id : null,
    paymentIntentId: typeof row.payment_intent_id === "string" ? row.payment_intent_id : null,
  };
}

async function claimLaundryPayment(orderId: string, amountCents: number, bagCount: number): Promise<LaundryPaymentClaim | null> {
  const { data, error } = await adminClient.rpc("claim_laundry_payment", {
    p_order: orderId,
    p_amount: amountCents,
    p_bags: bagCount,
  });
  if (error) return null;
  return readLaundryPaymentClaim(data);
}

async function attachLaundryPayment(paymentId: string, intentId: string): Promise<void> {
  await adminClient.rpc("attach_laundry_payment_intent", { p_payment: paymentId, p_intent: intentId });
}

async function finishLaundryPayment(paymentId: string, status: "succeeded" | "failed" | "canceled"): Promise<void> {
  await adminClient.rpc("finish_laundry_payment", { p_payment: paymentId, p_status: status });
}

async function prepareCharge(orderId: string): Promise<LaundryChargeGate | { error: string }> {
  const { data, error } = await adminClient.rpc("prepare_laundry_charge", { p_order: orderId });
  if (error) return { error: error.message };
  const gate = readLaundryChargeGate(data);
  return gate ?? { error: "Could not lock the order" };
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

function readCardError(e: unknown): { type?: string; code?: string; declineCode?: string; paymentIntentStatus?: string } {
  if (!e || typeof e !== "object") return {};
  const row = e as Record<string, unknown>;
  const nested = row.payment_intent;
  let paymentIntentStatus: string | undefined;
  if (nested && typeof nested === "object") {
    const status = (nested as Record<string, unknown>).status;
    if (typeof status === "string") paymentIntentStatus = status;
  }
  return {
    type: typeof row.type === "string" ? row.type : undefined,
    code: typeof row.code === "string" ? row.code : undefined,
    declineCode: typeof row.decline_code === "string" ? row.decline_code : undefined,
    paymentIntentStatus,
  };
}

async function loadIntent(id: string): Promise<IntentSnapshot | null> {
  try {
    return viewIntent(await stripe.paymentIntents.retrieve(id));
  } catch {
    return null;
  }
}

async function cancelIfOpen(id: string): Promise<"canceled" | "succeeded" | "processing" | "failed"> {
  try {
    const canceled = viewIntent(await stripe.paymentIntents.cancel(id));
    if (canceled.status === "canceled") return "canceled";
    if (canceled.status === "succeeded") return "succeeded";
    if (canceled.status === "processing") return "processing";
  } catch {
    // Retrieve below covers a success that landed during cancel.
  }
  const current = await loadIntent(id);
  if (!current) return "failed";
  if (current.status === "succeeded") return "succeeded";
  if (current.status === "processing") return "processing";
  if (current.status === "canceled") return "canceled";
  return "failed";
}

function viewIntent(pi: { id: string; status: string; amount: number }): IntentSnapshot {
  return { id: pi.id, status: pi.status, amount: pi.amount };
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}
