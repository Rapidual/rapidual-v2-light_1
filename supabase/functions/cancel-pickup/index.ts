import { recordBackendError } from "../_shared/backendErrors.ts";
import { adminClient, stripeConfigured, userClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { rpc, settleEndedHolds } from "../_shared/jobPayments.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// Cancels a "Pick up now" pickup before the bags are picked up. The customer sends
// the fee they saw, from cancel_quote(). If it has gone up since, nothing happens
// and the app asks again. An admin can cancel too, and that's always free.
//
// The cancel is saved first. If Stripe can't be reached to give back the hold,
// settle-job-holds does it within a minute or two.
serve("cancel-pickup", async (req) => {
  const limited = await rateLimit(req, "cancel-pickup");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  let jobId = "";
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Payments aren't set up yet" }, 503);
    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Sign in to continue" }, 401);
    const body = await req.json().catch(() => null) as { jobId?: unknown; agreedCents?: unknown; reason?: unknown } | null;
    jobId = typeof body?.jobId === "string" ? body.jobId : "";
    const agreed = Number(body?.agreedCents ?? 0);
    if (!jobId || !Number.isInteger(agreed) || agreed < 0) return json({ ok: false, message: "jobId is required" }, 400);

    const { data: job } = await adminClient.from("jobs").select("user_id").eq("id", jobId).maybeSingle();
    const mine = job?.user_id === user.id;
    if (!mine) {
      const { data: profile } = await adminClient.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
      if (!job || profile?.is_admin !== true) return json({ ok: false, message: "That pickup is gone" }, 404);
    }
    const canceled = await rpc<{ state: string; cancel_fee_cents: number | null }>("cancel_job", {
      p_job: jobId,
      p_actor: mine ? "customer" : "admin",
      p_actor_id: user.id,
      p_agreed_cents: agreed,
      p_reason: typeof body?.reason === "string" ? body.reason.slice(0, 120) : null,
    });
    try {
      const settled = await settleEndedHolds(jobId);
      if (settled.failed.length > 0) throw new Error(settled.failed[0]);
    } catch (e) {
      console.log(JSON.stringify({ component: "cancel-pickup", event: "hold_left_for_retry", jobId, message: e instanceof Error ? e.message : "unknown" }));
    }
    return json({ ok: true, state: canceled.state, feeCents: canceled.cancel_fee_cents ?? 0 });
  } catch (e) {
    caught(req, e);
    const hint = (e as { hint?: string | null }).hint ?? "";
    if (hint === "too_late") return json({ ok: false, code: "too_late", message: "We already have your bags, so this can't be canceled." }, 409);
    if (/^\d+$/.test(hint)) return json({ ok: false, code: "fee_changed", feeCents: Number(hint), message: "The cancel fee changed. Check it and try again." }, 409);
    const message = e instanceof Error ? e.message : "Error";
    // The pickup moved on between the check and the cancel.
    if (message === "We already have your bags") return json({ ok: false, code: "too_late", message: "We already have your bags, so this can't be canceled." }, 409);
    await recordBackendError("cancel-pickup", message, { jobId }).catch(() => undefined);
    return json({ ok: false, message: "That didn't cancel. Try again." }, 500);
  }
});
