import { decideSetupIntent } from "../../../packages/utils/src/billing.ts";
import { cardSaveKeepsPaymentStatus } from "../../../packages/utils/src/charges.ts";
import { stripe, userClient, ensureCustomer, adminClient, stripeConfigured, customerErrorResponse } from "../_shared/clients.ts";
import { checkoutIntegrityOn, clientMoneyFields, laundrySetupIdempotencyKey } from "../_shared/checkoutIntegrity.ts";
import { refuseIfDeletionPending } from "../_shared/deletionPending.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { setupView } from "../_shared/stripeView.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

/** So one card on two accounts can't pay for a neighbor credit. A card that can't be looked up is still saved: the credit waits for a person instead. */
async function notePrint(userId: string, paymentMethodId: string): Promise<void> {
  try {
    const print = (await stripe.paymentMethods.retrieve(paymentMethodId)).card?.fingerprint;
    if (print) await adminClient.rpc("note_card_print", { p_user: userId, p_print: print });
  } catch (e) {
    console.warn("card fingerprint not noted", e instanceof Error ? e.message : "error");
  }
}

// Saves a card for a laundry order without charging it. The PaymentIntent is
// created later, after WashHQ counts the bags (stripe-record-bag-count).
//
// SetupIntent (not a manual-capture authorization) because the count can land
// more than 7 days after scheduling, and the amount is unknown until then.
// Card authorizations expire; a saved off-session card does not.
serve("stripe-setup-laundry", async (req) => {
  const limited = await rateLimit(req, "stripe-setup-laundry");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" });

    const body = await req.json() as { orderId?: string; action?: string; setupIntentId?: string };
    if (await checkoutIntegrityOn()) {
      const money = clientMoneyFields(body as Record<string, unknown>);
      if (money.length > 0) return json({ ok: false, code: "client_price_rejected", message: "The server sets the price." }, 400);
    }
    const orderId = body.orderId;
    if (!orderId) return json({ ok: false, message: "Missing orderId" }, 400);

    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Not authenticated" }, 401);
    const pending = await refuseIfDeletionPending(user.id);
    if (pending) return pending;

    const { data: order } = await adminClient.from("orders")
      .select("id, user_id, payment_status, paid, counted_at")
      .eq("id", orderId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!order) return json({ ok: false, message: "Order not found" }, 404);
    if (order.paid === true || order.payment_status === "charged" || order.payment_status === "paid") {
      return json({ ok: false, message: "Order already charged" }, 409);
    }

    const customer = await ensureCustomer(user.id, user.email ?? undefined);

    if (body.action === "confirm") {
      if (!body.setupIntentId) return json({ ok: false, message: "Missing setupIntentId" }, 400);
      const si = await stripe.setupIntents.retrieve(body.setupIntentId);
      const decision = decideSetupIntent(setupView(si), {
        orderId: order.id as string,
        userId: user.id,
        stripeCustomerId: customer,
        alreadyCharged: false,
      });
      if (decision.action !== "save") return json({ ok: false, message: decision.reason }, 400);
      const keepStatus = cardSaveKeepsPaymentStatus(order.payment_status as string);
      const { error } = await adminClient.from("orders").update({
        stripe_payment_method_id: decision.paymentMethodId,
        ...(keepStatus ? {} : { payment_status: "method_saved" }),
      }).eq("id", order.id).eq("user_id", user.id);
      if (error) return json({ ok: false, message: error.message }, 500);
      await notePrint(user.id, decision.paymentMethodId);
      return json({
        ok: true,
        message: order.payment_status === "authentication_required"
          ? "Card saved. Your bank still needs to verify this charge."
          : keepStatus
            ? "Card updated. We'll retry this charge."
            : "Card saved. You'll be charged after we count the bags.",
      });
    }

    const key = await stripe.ephemeralKeys.create({ customer }, { apiVersion: "2024-06-20" });
    const setupBody = {
      customer,
      usage: "off_session" as const,
      automatic_payment_methods: { enabled: true },
      metadata: { kind: "laundry_setup", order_id: order.id as string, user_id: user.id },
    };
    const intent = await checkoutIntegrityOn()
      ? await stripe.setupIntents.create(setupBody, {
        idempotencyKey: laundrySetupIdempotencyKey({
          orderId: order.id as string,
          userId: user.id,
          paymentStatus: String(order.payment_status ?? "unpaid"),
        }),
      })
      : await stripe.setupIntents.create(setupBody);
    return json({
      ok: true,
      setupIntentId: intent.id,
      setupIntent: intent.client_secret,
      ephemeralKey: key.secret,
      customer,
    });
  } catch (e) {
    caught(req, e);
    const customerError = customerErrorResponse(e);
    if (customerError) return json({ ok: false, code: customerError.code, message: customerError.message }, customerError.status);
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});
