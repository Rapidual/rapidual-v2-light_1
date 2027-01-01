import { refundChoices, settleBagCount, type CountCase, type RefundToSend } from "../../../packages/utils/src/bagCountRefund.ts";
import { adminClient, stripeConfigured, userClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { refundSender } from "../_shared/orderRefunds.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// An admin's answer to "the bag count is wrong": keep the count, or say how many
// bags there really were and send the difference back. packages/utils has the rules.
//   { claimId, bags: 2 }     refund down to 2 bags
//   { claimId, bags: null }  the count was right
//   { claimId, quote: true } what each count would give back. Changes nothing.

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

serve("resolve-bag-count", async (req) => {
  const limited = await rateLimit(req, "resolve-bag-count");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Sign in again" }, 401);
    const { data: profile } = await adminClient.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
    if (profile?.is_admin !== true) return json({ ok: false, message: "Only an admin can do this" }, 403);

    const body = await req.json().catch(() => null) as { claimId?: unknown; bags?: unknown; quote?: unknown } | null;
    const claimId = typeof body?.claimId === "string" && UUID.test(body.claimId) ? body.claimId : null;
    const read = async (claim: string) => {
      const { data, error } = await adminClient.rpc("bag_count_case", { p_claim: claim });
      if (error) throw new Error(error.message);
      return data as CountCase;
    };
    if (claimId && body?.quote === true) return json({ ok: true, refunds: refundChoices(await read(claimId)) });
    const bags = body?.bags === null ? null : Number.isInteger(body?.bags) ? (body?.bags as number) : undefined;
    if (!claimId || bags === undefined) return json({ ok: false, message: "A report and a bag count are required" }, 400);
    if (bags !== null && !stripeConfigured()) return json({ ok: false, message: "Payments aren't set up, so nothing was refunded" }, 503);

    const sender = refundSender("bag count refund");
    const outcome = await settleBagCount(claimId, bags, {
      read,
      decide: async (claim, count, cents) => {
        const { data, error } = await adminClient.rpc("decide_bag_count", { p_claim: claim, p_bags: count, p_cents: cents, p_admin: user.id });
        // A hint marks a reason written for a person to read.
        if (error?.hint) return { ok: false, message: error.message };
        if (error) throw new Error(error.message);
        return { ok: true, refunds: (data ?? []) as RefundToSend[] };
      },
      ...sender,
    });

    switch (outcome.status) {
      case "kept": return json({ ok: true, refundedCents: 0 });
      case "refunded": return json({ ok: true, refundedCents: outcome.cents });
      case "refused": return json({ ok: false, message: outcome.message }, 409);
      case "failed": return json({ ok: false, message: `Stripe didn't send it: ${outcome.message}` }, 502);
      case "unknown": return json({ ok: false, message: "Stripe didn't answer. Try again. It can't be sent twice." }, 503);
    }
  } catch (error) {
    caught(req, error);
    console.error("resolve-bag-count", error instanceof Error ? error.message : error);
    return json({ ok: false, message: "That didn't go through. Try again. A refund can't be sent twice." }, 500);
  }
});
