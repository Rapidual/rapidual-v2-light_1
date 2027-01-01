import { recordOpenBackendError } from "../_shared/backendErrors.ts";
import { stripeConfigured } from "../_shared/clients.ts";
import { json } from "../_shared/cors.ts";
import { settleEndedHolds } from "../_shared/jobPayments.ts";
import { signedByJob } from "../_shared/signedJob.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// Called by job_holds_tick() in the database, once a minute at most, when a pickup
// ended and its card hold is still there. It gives the money back, or keeps the
// cancel fee the customer agreed to. The caller signs the body. Nobody else gets in.
serve("settle-job-holds", async (req) => {
  const limited = await rateLimit(req, "settle-job-holds");
  if (limited) return limited;
  const body = await req.text();
  if (!(await signedByJob(body, req.headers.get("x-job-signature"), Deno.env.get("JOB_HOLDS_SECRET") ?? null, new Date()))) {
    return json({ ok: false, message: "Forbidden" }, 403);
  }
  if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);
  try {
    const result = await settleEndedHolds(null);
    if (result.failed.length > 0) {
      await recordOpenBackendError("job-holds", "Some card holds could not be released. They will be tried again.", { failed: String(result.failed.length) });
      return json({ ok: false, settled: result.settled, failed: result.failed.length }, 500);
    }
    return json({ ok: true, settled: result.settled });
  } catch (e) {
    caught(req, e);
    await recordOpenBackendError("job-holds", e instanceof Error ? e.message : "settle failed", {});
    return json({ ok: false }, 500);
  }
});
