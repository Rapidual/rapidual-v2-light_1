import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { handleGrowthReferrals, type GrowthStore } from "./handler.ts";
import type { ReferralCodeRow, ReferralRedemptionRow } from "../../../packages/growth/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

function userClient(req: Request) {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
}

function adminClient() {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
}

function storeFor(admin: SupabaseClient): GrowthStore {
  return {
    flagOn: async () => {
      const { data } = await admin.from("app_settings").select("value").eq("key", "growth_referrals_claims").maybeSingle();
      return (data?.value as { enabled?: unknown } | null)?.enabled === true;
    },
    getCode: async (userId) => {
      const { data } = await admin.from("referral_codes").select("user_id, code").eq("user_id", userId).maybeSingle();
      return data ? { userId: data.user_id as string, code: data.code as string } : null;
    },
    insertCode: async (userId, code) => {
      const { data, error } = await admin.from("referral_codes").insert({ user_id: userId, code }).select("user_id, code").maybeSingle();
      if (error || !data) return null;
      return { userId: data.user_id as string, code: data.code as string };
    },
    listCodes: async () => {
      const { data } = await admin.from("referral_codes").select("user_id, code");
      return (data ?? []).map((row): ReferralCodeRow => ({ userId: row.user_id as string, code: row.code as string }));
    },
    getRedemption: async (refereeId) => {
      const { data } = await admin.from("referral_redemptions").select("referee_id, referrer_id, code, status").eq("referee_id", refereeId).maybeSingle();
      return data
        ? {
            refereeId: data.referee_id as string,
            referrerId: data.referrer_id as string,
            code: data.code as string,
            status: data.status as ReferralRedemptionRow["status"],
          }
        : null;
    },
    insertRedemption: async (row) => {
      const existing = await admin.from("referral_redemptions").select("referee_id, referrer_id, code, status").eq("referee_id", row.refereeId).maybeSingle();
      if (existing.data) {
        return {
          refereeId: existing.data.referee_id as string,
          referrerId: existing.data.referrer_id as string,
          code: existing.data.code as string,
          status: existing.data.status as ReferralRedemptionRow["status"],
        };
      }
      const { data, error } = await admin.from("referral_redemptions").insert({
        referee_id: row.refereeId,
        referrer_id: row.referrerId,
        code: row.code,
        status: "pending",
        idempotency_key: row.idempotencyKey,
      }).select("referee_id, referrer_id, code, status").single();
      if (error || !data) {
        const again = await admin.from("referral_redemptions").select("referee_id, referrer_id, code, status").eq("referee_id", row.refereeId).maybeSingle();
        if (again.data) {
          return {
            refereeId: again.data.referee_id as string,
            referrerId: again.data.referrer_id as string,
            code: again.data.code as string,
            status: again.data.status as ReferralRedemptionRow["status"],
          };
        }
        throw new Error("redeem");
      }
      return {
        refereeId: data.referee_id as string,
        referrerId: data.referrer_id as string,
        code: data.code as string,
        status: data.status as ReferralRedemptionRow["status"],
      };
    },
    completedOrderCount: async (userId) => {
      const { count } = await admin.from("orders").select("id", { count: "exact", head: true })
        .eq("user_id", userId).eq("stage", "delivered").eq("paid", true);
      return count ?? 0;
    },
    getOrder: async (orderId) => {
      const { data } = await admin.from("orders").select("id, user_id, stage, paid").eq("id", orderId).maybeSingle();
      return data
        ? { id: data.id as string, userId: data.user_id as string, stage: data.stage as string, paid: data.paid === true }
        : null;
    },
    unlockRedemption: async (refereeId, orderId) => {
      await admin.from("referral_redemptions").update({
        status: "unlocked",
        unlocked_at: new Date().toISOString(),
        first_order_id: orderId,
      }).eq("referee_id", refereeId).eq("status", "pending");
    },
    insertLedger: async (row) => {
      const { error } = await admin.from("customer_credits_ledger").insert({
        user_id: row.userId,
        cents: row.cents,
        reason: row.reason,
        redemption_id: row.redemptionId,
        order_id: row.orderId,
        idempotency_key: row.idempotencyKey,
      });
      if (error?.code === "23505") return "duplicate";
      if (error) throw new Error("ledger");
      return "inserted";
    },
    ledgerFor: async (userId) => {
      const { data } = await admin.from("customer_credits_ledger").select("cents").eq("user_id", userId);
      return (data ?? []).map((row) => ({ cents: row.cents as number }));
    },
    saveReview: async (row) => {
      const { error } = await admin.from("post_delivery_reviews").insert({
        order_id: row.orderId,
        user_id: row.userId,
        stars: row.stars,
        tip_cents: row.tipCents,
        issue_report: row.issueReport,
        route: row.route,
      });
      if (error?.code === "23505") return "duplicate";
      if (error) throw new Error("review");
      return "inserted";
    },
    randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
  };
}

serve("growth-referrals", async (req) => {
  const limited = await rateLimit(req, "growth-referrals");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, 405);
  try {
    const db = userClient(req);
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await db.auth.getUser(token);
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    const result = await handleGrowthReferrals(user ? { id: user.id } : null, body, storeFor(adminClient()));
    return json(result.body, result.status);
  } catch (e) {
    caught(req, e);
    console.error("growth-referrals failed", e instanceof Error ? e.message : "unknown");
    return json({ ok: false, code: "unavailable", message: "Could not check that right now" }, 500);
  }
});
