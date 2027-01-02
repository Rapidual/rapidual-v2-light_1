import { letGo, lookAt, type StripeFacts, type WatchDeps } from "../../../packages/utils/src/stripeWatch.ts";
import { recordOpenBackendError } from "../_shared/backendErrors.ts";
import { adminClient, stripe, stripeConfigured, userClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { signedByJob } from "../_shared/signedJob.ts";
import { caught, serve } from "../_shared/crash.ts";

// Asks Stripe about payments that could be stuck, and writes down what it said. It never charges and never refunds.
//   From the database, every ten minutes: a signed body. It checks what's due.
//   From an admin: { action: "check", intentId? } or { action: "release", intentId }.
// A hold is only let go when the database says the order it was for is over.
const INTENT = /^pi_\w{3,255}$/;
const EXPAND = { expand: ["latest_charge.balance_transaction"] };

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await adminClient.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}
const deps: WatchDeps = {
  retrieve: (id) => stripe.paymentIntents.retrieve(id, EXPAND),
  cancel: (id, idempotencyKey) => stripe.paymentIntents.cancel(id, EXPAND, { idempotencyKey }),
  save: async (facts: StripeFacts[]) => { await call("save_stripe_facts", { p_rows: facts }); },
  mayRelease: (id) => call("hold_to_release", { p_intent: id }),
  released: async (hold) => { await (hold.what === "pickup" ? call("job_hold_released", { p_charge: hold.row_id, p_reason: "let go in the war room" }) : call("shop_payment_released", { p_payment: hold.row_id, p_reason: "let go in the war room" })); },
};
const due = async () => (await call<{ intent_id: string }[]>("stripe_checks_due", { p_limit: 60 })).map((r) => r.intent_id);

async function isAdmin(req: Request): Promise<boolean> {
  const { data: { user } } = await userClient(req).auth.getUser();
  if (!user) return false;
  const { data } = await adminClient.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  return data?.is_admin === true;
}

serve("stripe-watch", async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, message: "POST required" }, 405);
  const raw = await req.text();
  const signature = req.headers.get("x-job-signature");
  try {
    if (signature) {
      if (!(await signedByJob(raw, signature, Deno.env.get("STRIPE_WATCH_SECRET") ?? null, new Date()))) return json({ ok: false, message: "Forbidden" }, 403);
    } else if (!(await isAdmin(req))) return json({ ok: false, message: "Only an admin can do this" }, 403);
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Payments aren't set up" }, 503);

    let body: { action?: unknown; intentId?: unknown } = {};
    try { body = JSON.parse(raw || "{}"); } catch { return json({ ok: false, message: "That request isn't readable" }, 400); }
    const id = typeof body.intentId === "string" && INTENT.test(body.intentId) ? body.intentId : null;
    if (!signature && body.action === "release") {
      if (!id) return json({ ok: false, message: "Which payment?" }, 400);
      const done = await letGo(id, deps);
      if (done.ok) return json({ ok: true });
      return json({ ok: false, code: done.code, message: done.code === "not_allowed" ? "That order is still open, so its hold stays." : done.code === "charged" ? "The card was already charged. Refund it instead." : "Stripe didn't let it go. Try again." }, done.code === "failed" ? 502 : 409);
    }
    const result = await lookAt(id && !signature ? [id] : await due(), deps);
    if (signature && result.failed > 0 && result.checked === 0) await recordOpenBackendError("stripe-watch", "Stripe didn't answer about any payment. It will be asked again.", { failed: String(result.failed) });
    return json({ ok: result.failed === 0, ...result });
  } catch (error) {
    caught(req, error);
    console.error("stripe-watch", error instanceof Error ? error.message : error);
    if (signature) await recordOpenBackendError("stripe-watch", error instanceof Error ? error.message : "check failed", {});
    return json({ ok: false, message: "That didn't go through. Try again." }, 500);
  }
});
