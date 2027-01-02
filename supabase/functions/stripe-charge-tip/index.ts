import {
  classifyStripeTipError,
  createUsableTipIntent,
  planTipCharge,
  tipFailureCopy,
  validateTip,
  type TipClientCode,
  type TipIntentView,
} from "../../../packages/utils/src/charges.ts";
import { stripe, userClient, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { stripeIdOf } from "../_shared/stripeView.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

// Off-session tip on the card saved at scheduling. One tip per delivered,
// paid order. A retry reuses the stored PaymentIntent. An open intent is
// cancelled before a different amount is created. tip_cents is written only
// from a PaymentIntent that Stripe reports as succeeded.

interface TipClaim {
  ok: boolean;
  code?: string;
  amount_cents?: number;
  pending_cents?: number;
  payment_intent_id: string | null;
  payment_method_id: string | null;
}

interface IntentSnapshot {
  id: string;
  status: string;
  amount: number;
  client_secret: string | null;
  customer: string | null;
}

serve("stripe-charge-tip", async (req) => {
  const limited = await rateLimit(req, "stripe-charge-tip");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (!stripeConfigured()) {
      return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);
    }

    const body = await readJson(req);
    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    const valid = validateTip(body.tipCents);
    if (!orderId || !valid.ok || valid.action !== "charge") {
      return fail("invalid", 400);
    }
    const cents = valid.cents;

    const supa = userClient(req);
    const { data: { user } } = await supa.auth.getUser();
    if (!user) return json({ ok: false, code: "unauthorized", message: "Not authenticated" }, 401);

    const { data: owned } = await supa.from("orders").select("id").eq("id", orderId).maybeSingle();
    if (!owned) return json({ ok: false, code: "not_found", message: "Order not found" }, 404);

    const { data: claimRaw, error: claimError } = await adminClient.rpc("reserve_order_tip", {
      p_order: orderId,
      p_user: user.id,
      p_cents: cents,
    });
    if (claimError) return fail("network", 503);
    const claim = readClaim(claimRaw);
    if (!claim) return fail("network", 503);

    if (claim.code === "not_found") return json({ ok: false, code: "not_found", message: "Order not found" }, 404);
    if (claim.code === "not_delivered") return fail("not_delivered", 409);
    if (claim.code === "unpaid") return fail("unpaid", 409);
    if (claim.code === "no_card") return fail("no_card", 409);
    if (claim.code === "invalid") return fail("invalid", 400);
    if (claim.code === "amount_reserved") return fail("in_progress", 409);
    if (claim.code === "already_tipped") {
      return json({
        ok: true,
        alreadyCharged: true,
        code: "already_charged",
        amountCents: claim.amount_cents ?? cents,
        message: tipFailureCopy("already_charged").message,
      });
    }

    const customerId = await customerFor(user.id);
    const paymentMethodId = claim.payment_method_id;
    if (!customerId || !paymentMethodId || !(await cardBelongsToCustomer(paymentMethodId, customerId))) {
      if (claim.code === "create") {
        await adminClient.from("orders").update({ pending_tip_cents: 0, tip_status: "none" })
          .eq("id", orderId).eq("user_id", user.id).eq("tip_cents", 0).is("stripe_tip_payment_intent_id", null);
      }
      return fail("no_card", 409);
    }

    let existing: TipIntentView | null = null;
    if (claim.code === "in_flight" && claim.payment_intent_id) {
      const loaded = await loadIntent(claim.payment_intent_id);
      if (!loaded) return fail("network", 503);
      existing = {
        id: loaded.id,
        status: loaded.status,
        amount: loaded.amount,
        clientSecret: loaded.client_secret,
      };
    }

    const { data: order } = await adminClient.from("orders").select(
      "stage, paid, tip_cents",
    ).eq("id", orderId).eq("user_id", user.id).maybeSingle();
    if (!order) return json({ ok: false, code: "not_found", message: "Order not found" }, 404);

    const plan = planTipCharge({
      orderId,
      requestedCents: cents,
      stage: String(order.stage ?? ""),
      paid: order.paid === true,
      tipCents: typeof order.tip_cents === "number" ? order.tip_cents : 0,
      paymentMethodId,
      existing,
    });

    if (plan.action === "already_tipped") {
      if (existing?.status === "succeeded") await recordSucceeded(orderId, user.id, existing.id, existing.amount);
      return json({
        ok: true,
        alreadyCharged: true,
        code: "already_charged",
        amountCents: plan.amountCents,
        message: tipFailureCopy("already_charged").message,
      });
    }
    if (plan.action === "pending") {
      return json({ ok: true, pending: true, amountCents: plan.amountCents, paymentIntentId: plan.paymentIntentId });
    }
    if (plan.action === "authenticate") {
      return authRequired(plan.paymentIntentId, plan.clientSecret, plan.amountCents);
    }
    if (plan.action === "not_delivered") return fail("not_delivered", 409);
    if (plan.action === "unpaid") return fail("unpaid", 409);
    if (plan.action === "no_card") return fail("no_card", 409);
    if (plan.action === "invalid") return fail("invalid", 400);

    let paymentIntentId = plan.action === "confirm_existing" ? plan.paymentIntentId : "";

    if (plan.action === "create") {
      if (existing?.status === "canceled") {
        await adminClient.from("orders").update({
          stripe_tip_payment_intent_id: null,
          pending_tip_cents: cents,
          tip_status: "pending",
        }).eq("id", orderId).eq("user_id", user.id).eq("stripe_tip_payment_intent_id", existing.id).eq("tip_cents", 0);
      }
      if (plan.cancelPaymentIntentId) {
        const canceled = await cancelIfOpen(plan.cancelPaymentIntentId);
        if (canceled === "succeeded") {
          const succeeded = await loadIntent(plan.cancelPaymentIntentId);
          if (succeeded) await recordSucceeded(orderId, user.id, succeeded.id, succeeded.amount);
          return json({
            ok: true,
            alreadyCharged: true,
            code: "already_charged",
            amountCents: succeeded?.amount,
            message: tipFailureCopy("already_charged").message,
          });
        }
        if (canceled === "processing") {
          return json({ ok: true, pending: true, paymentIntentId: plan.cancelPaymentIntentId });
        }
        if (canceled !== "canceled") return fail("in_progress", 409);
        const cleared = await adminClient.from("orders").update({
          stripe_tip_payment_intent_id: null,
          pending_tip_cents: cents,
          tip_status: "pending",
        }).eq("id", orderId).eq("user_id", user.id).eq("stripe_tip_payment_intent_id", plan.cancelPaymentIntentId).eq("tip_cents", 0).select("id");
        if (!cleared.data || cleared.data.length === 0) return fail("in_progress", 409);
      }

      let created: IntentSnapshot | null;
      try {
        created = await createUsableTipIntent(plan.idempotencyKey, {
          create: async (idempotencyKey) => viewIntent(await stripe.paymentIntents.create({
            amount: cents,
            currency: "usd",
            customer: customerId,
            payment_method: paymentMethodId,
            payment_method_types: ["card"],
            metadata: { kind: "tip", user_id: user.id, order_id: orderId, tip_cents: String(cents) },
            description: "Rapidual driver tip",
          }, { idempotencyKey })),
          retrieve: loadIntent,
        });
      } catch {
        return fail("network", 503);
      }
      if (!created) return fail("network", 503);

      const { data: attached, error: attachError } = await adminClient.rpc("attach_tip_intent", {
        p_order: orderId,
        p_user: user.id,
        p_pi: created.id,
        p_cents: cents,
      });
      if (attachError) return fail("network", 503);
      const attachment = readClaim(attached);
      if (!attachment?.ok) {
        if (created.status !== "succeeded" && created.status !== "processing") {
          await cancelIfOpen(created.id);
        }
        if (attachment?.code === "already_tipped") {
          return json({
            ok: true,
            alreadyCharged: true,
            code: "already_charged",
            amountCents: attachment.amount_cents,
            message: tipFailureCopy("already_charged").message,
          });
        }
        return fail("in_progress", 409);
      }
      paymentIntentId = created.id;
    }

    return await confirmOffSession(orderId, user.id, paymentIntentId, paymentMethodId, cents);
  } catch {
    return fail("network", 503);
  }
});

function fail(code: TipClientCode, status: number) {
  const copy = tipFailureCopy(code);
  return json({ ok: false, code, message: copy.message, title: copy.title }, status);
}

function authRequired(paymentIntentId: string, clientSecret: string | null, amountCents: number) {
  const copy = tipFailureCopy("authentication_required");
  return json({
    ok: false,
    code: "authentication_required",
    message: copy.message,
    title: copy.title,
    clientSecret,
    paymentIntentId,
    amountCents,
  }, 402);
}

async function confirmOffSession(
  orderId: string,
  userId: string,
  paymentIntentId: string,
  paymentMethodId: string,
  cents: number,
) {
  let confirmed: IntentSnapshot | null = null;
  try {
    confirmed = viewIntent(await stripe.paymentIntents.confirm(paymentIntentId, {
      payment_method: paymentMethodId,
      off_session: true,
      error_on_requires_action: true,
    }));
  } catch (e) {
    const failure = readStripeFailure(e);
    const retrieved = await loadIntent(paymentIntentId);
    const status = retrieved?.status ?? failure?.paymentIntentStatus;
    if (status === "succeeded" || status === "processing") {
      confirmed = retrieved;
    } else if (classifyStripeTipError({
      type: failure?.type,
      code: failure?.code,
      declineCode: failure?.declineCode,
      statusCode: failure?.statusCode,
      paymentIntentStatus: status,
    }) === "authentication_required") {
      return authRequired(paymentIntentId, retrieved?.client_secret ?? failure?.clientSecret ?? null, cents);
    } else if (classifyStripeTipError({
      type: failure?.type,
      code: failure?.code,
      declineCode: failure?.declineCode,
      statusCode: failure?.statusCode,
      paymentIntentStatus: status,
    }) === "network" && !retrieved) {
      return fail("network", 503);
    } else {
      return fail("declined", 402);
    }
  }

  if (!confirmed) return fail("network", 503);
  if (confirmed.status === "processing") {
    return json({ ok: true, pending: true, amountCents: confirmed.amount, paymentIntentId: confirmed.id });
  }
  if (confirmed.status !== "succeeded") {
    if (confirmed.status === "requires_action") return authRequired(confirmed.id, confirmed.client_secret, confirmed.amount);
    return fail("declined", 402);
  }

  const recorded = await recordSucceeded(orderId, userId, confirmed.id, confirmed.amount);
  if (!recorded) return fail("network", 503);
  return json({
    ok: true,
    amountCents: confirmed.amount,
    paymentIntentId: confirmed.id,
    message: "Tip sent — 100% goes to your driver.",
  });
}

async function recordSucceeded(orderId: string, userId: string, paymentIntentId: string, amount: number): Promise<boolean> {
  const { error } = await adminClient.rpc("record_succeeded_tip", {
    p_order: orderId,
    p_user: userId,
    p_pi: paymentIntentId,
    p_cents: amount,
  });
  return !error;
}

async function customerFor(userId: string): Promise<string | null> {
  const { data } = await adminClient.from("profiles").select("stripe_customer_id").eq("id", userId).maybeSingle();
  return typeof data?.stripe_customer_id === "string" ? data.stripe_customer_id : null;
}

async function cardBelongsToCustomer(paymentMethodId: string, customerId: string): Promise<boolean> {
  try {
    const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
    return stripeIdOf(pm.customer) === customerId;
  } catch {
    return false;
  }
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
    // The intent may have succeeded between the read and the cancel.
  }
  const current = await loadIntent(id);
  if (!current) return "failed";
  if (current.status === "succeeded") return "succeeded";
  if (current.status === "processing") return "processing";
  if (current.status === "canceled") return "canceled";
  return "failed";
}

function viewIntent(pi: {
  id: string;
  status: string;
  amount: number;
  client_secret?: string | null;
  customer?: unknown;
}): IntentSnapshot {
  return {
    id: pi.id,
    status: pi.status,
    amount: pi.amount,
    client_secret: pi.client_secret ?? null,
    customer: stripeIdOf(pi.customer),
  };
}

function readClaim(data: unknown): TipClaim | null {
  if (!data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  return {
    ok: row.ok === true,
    code: typeof row.code === "string" ? row.code : undefined,
    amount_cents: typeof row.amount_cents === "number" ? row.amount_cents : undefined,
    pending_cents: typeof row.pending_cents === "number" ? row.pending_cents : undefined,
    payment_intent_id: typeof row.payment_intent_id === "string" ? row.payment_intent_id : null,
    payment_method_id: typeof row.payment_method_id === "string" ? row.payment_method_id : null,
  };
}

interface StripeFailureView {
  type?: string;
  code?: string;
  declineCode?: string;
  statusCode?: number;
  paymentIntentStatus?: string;
  clientSecret?: string | null;
}

function readStripeFailure(e: unknown): StripeFailureView | null {
  if (!e || typeof e !== "object") return null;
  const row = e as Record<string, unknown>;
  const nested = row.payment_intent;
  let paymentIntentStatus: string | undefined;
  let clientSecret: string | null | undefined;
  if (nested && typeof nested === "object") {
    const pi = nested as Record<string, unknown>;
    paymentIntentStatus = typeof pi.status === "string" ? pi.status : undefined;
    clientSecret = typeof pi.client_secret === "string" ? pi.client_secret : null;
  }
  return {
    type: typeof row.type === "string" ? row.type : undefined,
    code: typeof row.code === "string" ? row.code : undefined,
    declineCode: typeof row.decline_code === "string" ? row.decline_code : undefined,
    statusCode: typeof row.statusCode === "number" ? row.statusCode : undefined,
    paymentIntentStatus,
    clientSecret,
  };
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
