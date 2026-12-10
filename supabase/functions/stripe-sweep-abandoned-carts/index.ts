import { sweepPaymentIntent } from "../../../packages/utils/src/abandonedCart.ts";
import { secretsEqual } from "../../../packages/utils/src/billing.ts";
import { recordBackendError } from "../_shared/backendErrors.ts";
import { stripe, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { json } from "../_shared/cors.ts";

// pg_cron calls run_abandoned_cart_sweep, which POSTs here when private.cart_sweep
// has a URL and secret. The secret is CART_SWEEP_SECRET on the function. It is
// not in git. A second run while the lease is held does no work.
//
// A PaymentIntent that has succeeded is left alone, including the order row.
// Cancel is idempotent: an already canceled PaymentIntent is not canceled again.
Deno.serve(async (req) => {
  if (!secretsEqual(req.headers.get("x-sweep-secret"), Deno.env.get("CART_SWEEP_SECRET"))) {
    return json({ ok: false, message: "Not authenticated" }, 401);
  }
  if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);

  const started = await adminClient.rpc("begin_abandoned_cart_sweep");
  if (started.error || started.data !== true) {
    return json({ ok: true, skipped: true });
  }

  let canceled = 0;
  let left = 0;
  try {
    const listed = await adminClient.rpc("list_abandoned_retail_orders");
    if (listed.error) {
      await recordBackendError("stripe-sweep-abandoned-carts", listed.error.message, { step: "list" });
      return json({ ok: false, message: "Could not list abandoned checkouts" }, 500);
    }
    const rows = Array.isArray(listed.data) ? listed.data : [];
    for (const row of rows) {
      const orderId = typeof row?.order_id === "string" ? row.order_id : "";
      const paymentIntentId = typeof row?.payment_intent_id === "string" ? row.payment_intent_id : "";
      if (!orderId || !paymentIntentId) continue;
      try {
        const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
        const action = sweepPaymentIntent(intent.status);
        if (action !== "cancel") {
          left += 1;
          continue;
        }
        const result = await stripe.paymentIntents.cancel(paymentIntentId);
        if (result.status !== "canceled") {
          await recordBackendError("stripe-sweep-abandoned-carts", `cancel returned ${result.status}`, {
            order_id: orderId,
            payment_intent_id: paymentIntentId,
          });
          continue;
        }
        canceled += 1;
      } catch (error) {
        await recordBackendError(
          "stripe-sweep-abandoned-carts",
          error instanceof Error ? error.message : "cancel failed",
          { order_id: orderId, payment_intent_id: paymentIntentId },
        );
      }
    }
  } finally {
    const finished = await adminClient.rpc("finish_abandoned_cart_sweep");
    if (finished.error) console.error("abandoned cart sweep lease was not released", finished.error);
  }
  return json({ ok: true, canceled, left });
});
