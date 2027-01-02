import { staleHoldAction } from "../../../packages/utils/src/paymentGuard.ts";
import { recordOpenBackendError } from "../_shared/backendErrors.ts";
import { adminClient, stripe, stripeConfigured } from "../_shared/clients.ts";
import { json } from "../_shared/cors.ts";
import { paymentGuardSettings } from "../_shared/paymentGuard.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { signedByJob } from "../_shared/signedJob.ts";
import { serve } from "../_shared/crash.ts";

// The database calls this when payment_guard is on and a job or shop hold is still
// open on an abandoned or ended order. The body is signed. A PaymentIntent that is
// already canceled is finished without a second cancel. A succeeded charge is left alone.
serve("reconcile-stale-holds", async (req) => {
  const limited = await rateLimit(req, "reconcile-stale-holds");
  if (limited) return limited;
  const body = await req.text();
  if (!(await signedByJob(body, req.headers.get("x-job-signature"), Deno.env.get("STALE_HOLDS_SECRET") ?? null, new Date()))) {
    return json({ ok: false, message: "Forbidden" }, 403);
  }
  const settings = await paymentGuardSettings();
  if (!settings.enabled) return json({ ok: true, skipped: true, code: "off" });
  if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);

  const claimed = await adminClient.rpc("claim_stale_holds", { p_limit: 20 });
  if (claimed.error) {
    await recordOpenBackendError("stale-holds", claimed.error.message, {});
    return json({ ok: false, code: "claim_failed" }, 500);
  }
  const rows = (claimed.data ?? []) as { kind: string; row_id: string; stripe_payment_intent_id: string }[];
  let released = 0;
  let left = 0;
  for (const row of rows) {
    try {
      const intent = await stripe.paymentIntents.retrieve(row.stripe_payment_intent_id);
      const action = staleHoldAction(intent.status);
      if (action === "cancel") {
        await stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `stale-hold:${intent.id}` });
      }
      const finished = await adminClient.rpc("finish_stale_hold", {
        p_intent: intent.id,
        p_outcome: action === "leave" ? "left" : action,
      });
      if (finished.error) throw new Error(finished.error.message);
      if (action === "leave") {
        left += 1;
        continue;
      }
      if (finished.data === "released" || finished.data === "duplicate") released += 1;
    } catch (error) {
      left += 1;
      await recordOpenBackendError("stale-holds", error instanceof Error ? error.message : "release failed", { intent: row.stripe_payment_intent_id });
    }
  }
  return json({ ok: left === 0, released, left });
});
