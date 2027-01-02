import { recordOpenBackendError } from "../_shared/backendErrors.ts";
import { stripeConfigured } from "../_shared/clients.ts";
import { json } from "../_shared/cors.ts";
import { settleShop } from "../_shared/shopPayments.ts";
import { signedByJob } from "../_shared/signedJob.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// Called by shop_orders_tick() in the database, once a minute at most, when a store
// order has money to move: a charge for what's coming, a hold to give back, or a
// refund. The caller signs the body. Nobody else gets in.
serve("settle-shop-orders", async (req) => {
  const limited = await rateLimit(req, "settle-shop-orders");
  if (limited) return limited;
  const body = await req.text();
  if (!(await signedByJob(body, req.headers.get("x-job-signature"), Deno.env.get("SHOP_ORDERS_SECRET") ?? null, new Date()))) {
    return json({ ok: false, message: "Forbidden" }, 403);
  }
  if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);
  try {
    const { done, later, failed } = await settleShop();
    if (failed.length > 0) {
      await recordOpenBackendError("shop-orders", "Some store orders could not be settled. They will be tried again.", { failed: String(failed.length), first: failed[0] ?? "" });
      return json({ ok: false, done, later, failed: failed.length }, 500);
    }
    return json({ ok: true, done, later });
  } catch (e) {
    caught(req, e);
    await recordOpenBackendError("shop-orders", e instanceof Error ? e.message : "settle failed", {});
    return json({ ok: false }, 500);
  }
});
