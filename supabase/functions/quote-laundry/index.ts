import { createClient } from "npm:@supabase/supabase-js@2";
import { PROMO_USED, answerPromo, laundryOffers } from "../../../packages/utils/src/edge/laundryQuote.ts";
import { corsHeaders, json } from "../_shared/cors.ts";

// Prices a promo code for the app. The amounts come from quoteLaundryCharge,
// the same function stripe-record-bag-count and stripe-retry-laundry charge
// with. This function reads counts under the caller's own RLS and writes nothing.
// It does not import _shared/clients.ts, which needs a Stripe key to load.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const authorization = req.headers.get("Authorization") ?? "";
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false },
    });
    const token = authorization.replace(/^Bearer\s+/i, "");
    const { data: { user } } = await db.auth.getUser(token);
    if (!user) return json({ ok: false, code: "unauthorized", message: "Sign in to continue" }, 401);

    const body = await req.json().catch(() => null) as { action?: unknown; promoCode?: unknown } | null;
    if (body?.action === "promo") {
      const answer = answerPromo(body.promoCode);
      if (!answer.ok) return json(answer);
      // answer.code is one of ours, letters and digits only, so it is safe in ilike.
      const { count, error } = await db.from("orders").select("id", { count: "exact", head: true })
        .eq("user_id", user.id).ilike("promo_code", answer.code);
      if (error || count === null) return json({ ok: false, code: "unavailable", message: "Could not check that right now" }, 500);
      return json(count > 0 ? PROMO_USED : answer);
    }
    if (body?.action === "offers") {
      const { count, error } = await db.from("orders").select("id", { count: "exact", head: true }).eq("user_id", user.id);
      if (error || count === null) return json({ ok: false, code: "unavailable", message: "Could not load offers" }, 500);
      return json({ ok: true, offers: laundryOffers(count) });
    }
    return json({ ok: false, code: "bad_request", message: "action must be promo or offers" }, 400);
  } catch (e) {
    console.error("quote-laundry failed", e instanceof Error ? e.message : "unknown");
    return json({ ok: false, code: "unavailable", message: "Could not check that right now" }, 500);
  }
});
