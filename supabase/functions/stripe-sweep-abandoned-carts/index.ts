import { isUnknownPaymentIntent, sweepPaymentIntent } from "../../../packages/utils/src/abandonedCart.ts";
import { secretsEqual } from "../../../packages/utils/src/billing.ts";
import { BackendErrorNotRecorded, recordBackendError } from "../_shared/backendErrors.ts";
import { stripe, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { json } from "../_shared/cors.ts";

// pg_cron calls run_abandoned_cart_sweep, which POSTs here. verify_jwt is false.
// CART_SWEEP_SECRET authenticates the call. It is not in git.
//
// Age is the PaymentIntent created time, with a 30-minute margin. A succeeded
// PaymentIntent is a normal outcome and is not logged. The order is marked
// canceled only after Stripe says the PaymentIntent is canceled.
Deno.serve(async (req) => {
  if (!secretsEqual(req.headers.get("x-sweep-secret"), Deno.env.get("CART_SWEEP_SECRET"))) {
    return json({ ok: false, message: "Not authenticated" }, 401);
  }
  if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);

  const started = await adminClient.rpc("begin_abandoned_cart_sweep");
  const token = typeof started.data === "string" ? started.data : null;
  if (started.error || !token) return json({ ok: true, skipped: true });

  let canceled = 0;
  let left = 0;
  let recordFailures = 0;
  const now = Math.floor(Date.now() / 1000);

  const note = async (message: string, context: Record<string, string>) => {
    try {
      await recordBackendError("stripe-sweep-abandoned-carts", message, context);
    } catch (error) {
      if (error instanceof BackendErrorNotRecorded) recordFailures += 1;
      else recordFailures += 1;
    }
  };

  try {
    const listed = await adminClient.rpc("list_abandoned_retail_orders");
    if (listed.error) {
      await note(listed.error.message, { step: "list" });
    } else {
      const rows = Array.isArray(listed.data) ? listed.data : [];
      for (const row of rows) {
        const orderId = typeof row?.order_id === "string" ? row.order_id : "";
        const paymentIntentId = typeof row?.payment_intent_id === "string" ? row.payment_intent_id : "";
        if (!orderId || !paymentIntentId) continue;
        try {
          const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
          const action = sweepPaymentIntent(intent.status, intent.created, now);
          if (action === "too_new" || action === "leave_succeeded") {
            left += 1;
            continue;
          }
          if (action === "cancel") {
            const result = await stripe.paymentIntents.cancel(paymentIntentId);
            if (result.status !== "canceled") {
              await note(`cancel returned ${result.status}`, {
                order_id: orderId,
                payment_intent_id: paymentIntentId,
              });
              continue;
            }
          }
          const confirmed = await adminClient.rpc("cancel_abandoned_retail_order", {
            p_order: orderId,
            p_intent: paymentIntentId,
          });
          if (confirmed.error) {
            await note(confirmed.error.message, { order_id: orderId, payment_intent_id: paymentIntentId });
            continue;
          }
          await adminClient.rpc("clear_unknown_sweep_intent", { p_intent: paymentIntentId });
          canceled += 1;
        } catch (error) {
          if (isUnknownPaymentIntent(error)) {
            const noted = await adminClient.rpc("note_unknown_sweep_intent", { p_intent: paymentIntentId });
            if (noted.error) await note(noted.error.message, { payment_intent_id: paymentIntentId });
            continue;
          }
          await note(error instanceof Error ? error.message : "cancel failed", {
            order_id: orderId,
            payment_intent_id: paymentIntentId,
          });
        }
      }
    }
  } finally {
    const finished = await adminClient.rpc("finish_abandoned_cart_sweep", { p_owner: token });
    if (finished.error) console.error("abandoned cart sweep lease was not released", finished.error);
  }

  if (recordFailures > 0) {
    return json({ ok: false, canceled, left, recordFailures }, 500);
  }
  return json({ ok: true, canceled, left });
});
