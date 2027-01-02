import {
  isSucceededDuringCancel,
  isUnknownPaymentIntent,
  mapWithConcurrency,
  requiresActionWindowSeconds,
  SWEEP_BATCH_LIMIT,
  SWEEP_STRIPE_CONCURRENCY,
  accountProbeMatches,
  sweepGiveUpsAllowed,
  sweepPaymentIntent,
} from "../../../packages/utils/src/abandonedCart.ts";
import { secretsEqual } from "../../../packages/utils/src/billing.ts";
import { BackendErrorNotRecorded, recordBackendError } from "../_shared/backendErrors.ts";
import { stripe, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { json } from "../_shared/cors.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

// pg_cron calls run_abandoned_cart_sweep, which POSTs here. verify_jwt is false.
// CART_SWEEP_SECRET authenticates the call. It is not in git.
//
// Age is the PaymentIntent created time, with a 60-minute margin. requires_action
// waits at least six hours. A succeeded PaymentIntent, including one that
// succeeds between retrieve and cancel, is a normal outcome and is not logged.
// The order is marked canceled only through cancel_abandoned_retail_order.
serve("stripe-sweep-abandoned-carts", async (req) => {
  const limited = await rateLimit(req, "stripe-sweep-abandoned-carts");
  if (limited) return limited;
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
  const actionWindow = requiresActionWindowSeconds(Number(Deno.env.get("CART_SWEEP_REQUIRES_ACTION_SECONDS")));

  const note = async (message: string, context: Record<string, string>) => {
    try {
      await recordBackendError("stripe-sweep-abandoned-carts", message, context);
    } catch (error) {
      if (error instanceof BackendErrorNotRecorded) recordFailures += 1;
      else recordFailures += 1;
    }
  };

  const park = async (orderId: string) => {
    const parked = await adminClient.rpc("note_sweep_attempt", { p_order: orderId });
    if (parked.error) await note(parked.error.message, { order_id: orderId, step: "park" });
  };

  try {
    const listed = await adminClient.rpc("list_abandoned_retail_orders");
    if (listed.error) {
      await note(listed.error.message, { step: "list" });
    } else {
      const rows = (Array.isArray(listed.data) ? listed.data : []).slice(0, SWEEP_BATCH_LIMIT);
      let retrieves = 0;
      let misses = 0;
      const unknowns: { orderId: string; paymentIntentId: string }[] = [];
      let probeOk = false;
      try {
        await stripe.balance.retrieve();
        const expectedAccount = Deno.env.get("STRIPE_ACCOUNT_ID");
        if ((expectedAccount ?? "").trim()) {
          const account = await stripe.accounts.retrieve();
          const accountId = typeof account.id === "string" ? account.id : null;
          probeOk = accountProbeMatches(accountId, expectedAccount);
          if (!probeOk) await note("stripe account id does not match STRIPE_ACCOUNT_ID", { step: "probe" });
        } else {
          probeOk = true;
        }
      } catch (error) {
        await note(error instanceof Error ? error.message : "stripe account probe failed", { step: "probe" });
      }
      await mapWithConcurrency(rows, SWEEP_STRIPE_CONCURRENCY, async (row) => {
        const orderId = typeof row?.order_id === "string" ? row.order_id : "";
        const paymentIntentId = typeof row?.payment_intent_id === "string" ? row.payment_intent_id : "";
        if (!orderId) return;
        if (!paymentIntentId) {
          const confirmed = await adminClient.rpc("cancel_abandoned_retail_order", {
            p_order: orderId,
            p_intent: null,
          });
          if (confirmed.error) {
            await note(confirmed.error.message, { order_id: orderId, step: "no_payment_intent" });
            await park(orderId);
            return;
          }
          if (confirmed.data === true) canceled += 1;
          else left += 1;
          return;
        }
        try {
          const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
          retrieves += 1;
          const cleared = await adminClient.rpc("clear_unknown_sweep_streak", { p_order: orderId });
          if (cleared.error) await note(cleared.error.message, { order_id: orderId, step: "clear_streak" });
          const action = sweepPaymentIntent(intent.status, intent.created, now, actionWindow);
          if (action === "too_new" || action === "leave_succeeded") {
            left += 1;
            return;
          }
          if (action === "cancel") {
            const result = await stripe.paymentIntents.cancel(paymentIntentId);
            if (result.status === "succeeded") {
              left += 1;
              return;
            }
            if (result.status !== "canceled") {
              await note(`cancel returned ${result.status}`, {
                order_id: orderId,
                payment_intent_id: paymentIntentId,
              });
              await park(orderId);
              return;
            }
          }
          const confirmed = await adminClient.rpc("cancel_abandoned_retail_order", {
            p_order: orderId,
            p_intent: paymentIntentId,
          });
          if (confirmed.error) {
            await note(confirmed.error.message, { order_id: orderId, payment_intent_id: paymentIntentId });
            await park(orderId);
            return;
          }
          await adminClient.rpc("clear_unknown_sweep_intent", { p_intent: paymentIntentId });
          canceled += 1;
        } catch (error) {
          if (isSucceededDuringCancel(error)) {
            left += 1;
            return;
          }
          if (isUnknownPaymentIntent(error)) {
            retrieves += 1;
            misses += 1;
            unknowns.push({ orderId, paymentIntentId });
            return;
          }
          await note(error instanceof Error ? error.message : "cancel failed", {
            order_id: orderId,
            payment_intent_id: paymentIntentId,
          });
          await park(orderId);
        }
      });
      const allowGiveUps = sweepGiveUpsAllowed({ retrieves, misses, probeOk });
      if (!allowGiveUps && unknowns.length > 0) {
        const skipped = await adminClient.rpc("note_sweep_skipped_give_up", {
          p_context: {
            step: "circuit_breaker",
            retrieves: String(retrieves),
            misses: String(misses),
            probe: probeOk ? "ok" : "failed",
          },
        });
        if (skipped.error) await note(skipped.error.message, { step: "circuit_breaker" });
      }
      for (const unknown of unknowns) {
        const noted = await adminClient.rpc("note_unknown_sweep_intent", { p_intent: unknown.paymentIntentId });
        if (noted.error) await note(noted.error.message, { payment_intent_id: unknown.paymentIntentId });
        if (!allowGiveUps) {
          await park(unknown.orderId);
          left += 1;
          continue;
        }
        const abandoned = await adminClient.rpc("abandon_unknown_sweep_order", {
          p_order: unknown.orderId,
          p_intent: unknown.paymentIntentId,
        });
        if (abandoned.error) {
          await note(abandoned.error.message, { order_id: unknown.orderId, payment_intent_id: unknown.paymentIntentId });
          await park(unknown.orderId);
          continue;
        }
        if (abandoned.data === true) canceled += 1;
        else left += 1;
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
