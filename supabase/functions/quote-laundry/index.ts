import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { creditCents } from "../../../packages/utils/src/billing.ts";
import { PROMO_USED, answerPartner, answerPromo, laundryOffers, mayBePartner } from "../../../packages/utils/src/edge/laundryQuote.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// Prices a promo code for the app. The amounts come from quoteLaundryCharge,
// the same function stripe-record-bag-count and stripe-retry-laundry charge
// with. This function reads counts under the caller's own RLS and writes nothing.
// It does not import _shared/clients.ts, which needs a Stripe key to load.
/** Credits no order is holding. None on any failure, or before the table exists: an offer that might not work isn't shown. */
async function unusedCredits(db: SupabaseClient, userId: string): Promise<string[]> {
  const { data, error } = await db.from("customer_credits").select("code").eq("user_id", userId).order("created_at");
  const codes = (data ?? []).map((r: { code: string }) => r.code);
  if (error || codes.length === 0) return [];
  const used = await db.from("orders").select("promo_code").eq("user_id", userId).in("promo_code", codes);
  if (used.error) return [];
  const taken = new Set((used.data ?? []).map((r: { promo_code: string | null }) => r.promo_code));
  return codes.filter((c: string) => !taken.has(c));
}

serve("quote-laundry", async (req) => {
  const limited = await rateLimit(req, "quote-laundry");
  if (limited) return limited;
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
      // Counted only while payment_guard is on. A failed count leaves the quote as it was.
      const noted = await db.rpc("note_promo_attempt", { p_code: typeof body.promoCode === "string" ? body.promoCode : "" });
      const note = noted.data as { ok?: unknown; code?: unknown } | null;
      if (!noted.error && note && note.ok === false && note.code === "promo_velocity") {
        return json({ ok: false, code: "promo_velocity", message: "That promo was tried too many times. Wait and try again." }, 429);
      }
      // A building's or a partner's code. The database says whether this person can use it. Missing before 0131, which means no.
      if (mayBePartner(body.promoCode)) {
        const checked = await db.rpc("check_partner_code", { p_code: String(body.promoCode) });
        if (checked.error && checked.status !== 404) return json({ ok: false, code: "unavailable", message: "Could not check that right now" }, 500);
        return json(answerPartner(body.promoCode, checked.data));
      }
      const answer = answerPromo(body.promoCode);
      if (!answer.ok) return json(answer);
      // A credit has to be theirs. Their own rows are all they can read, so not found means no.
      if (creditCents(answer.code) !== null) {
        const mine = await db.from("customer_credits").select("code").eq("code", answer.code).maybeSingle();
        if (mine.error) return json({ ok: false, code: "unavailable", message: "Could not check that right now" }, 500);
        if (!mine.data) return json({ ok: false, code: "promo_invalid", message: "That code isn't valid." });
      }
      // answer.code is one of ours, letters and digits only, so it is safe in ilike.
      const { count, error } = await db.from("orders").select("id", { count: "exact", head: true })
        .eq("user_id", user.id).ilike("promo_code", answer.code);
      if (error || count === null) return json({ ok: false, code: "unavailable", message: "Could not check that right now" }, 500);
      return json(count > 0 ? PROMO_USED : answer);
    }
    if (body?.action === "offers") {
      const { count, error } = await db.from("orders").select("id", { count: "exact", head: true }).eq("user_id", user.id);
      if (error || count === null) return json({ ok: false, code: "unavailable", message: "Could not load offers" }, 500);
      return json({ ok: true, offers: laundryOffers(count, await unusedCredits(db, user.id)) });
    }
    return json({ ok: false, code: "bad_request", message: "action must be promo or offers" }, 400);
  } catch (e) {
    caught(req, e);
    console.error("quote-laundry failed", e instanceof Error ? e.message : "unknown");
    return json({ ok: false, code: "unavailable", message: "Could not check that right now" }, 500);
  }
});
