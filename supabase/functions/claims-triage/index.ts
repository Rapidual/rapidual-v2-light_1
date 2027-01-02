import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { handleClaimsTriage, type ClaimsStore } from "./handler.ts";
import type { ClaimOrderSnapshot, ExistingClaim, PhotoEvidence } from "../../../packages/growth/src/index.ts";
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

async function deliveredAt(admin: SupabaseClient, orderId: string): Promise<string | null> {
  const { data } = await admin.from("stops").select("completed_at")
    .eq("order_id", orderId).eq("kind", "laundry_return").eq("status", "completed")
    .order("completed_at", { ascending: false }).limit(1).maybeSingle();
  if (typeof data?.completed_at === "string") return data.completed_at;
  const order = await admin.from("orders").select("updated_at, stage").eq("id", orderId).maybeSingle();
  return order.data?.stage === "delivered" && typeof order.data.updated_at === "string" ? order.data.updated_at : null;
}

function storeFor(admin: SupabaseClient): ClaimsStore {
  return {
    flagOn: async () => {
      const { data } = await admin.from("app_settings").select("value").eq("key", "growth_referrals_claims").maybeSingle();
      return (data?.value as { enabled?: unknown } | null)?.enabled === true;
    },
    getOrder: async (orderId) => {
      const { data } = await admin.from("orders").select("id, user_id, stage, paid, amount_cents").eq("id", orderId).maybeSingle();
      if (!data) return null;
      const home = data.stage === "delivered" ? await deliveredAt(admin, orderId) : null;
      const snapshot: ClaimOrderSnapshot = {
        id: data.id as string,
        userId: data.user_id as string,
        stage: data.stage as string,
        paid: data.paid === true,
        amountCents: typeof data.amount_cents === "number" ? data.amount_cents : null,
        deliveredAt: home,
      };
      return snapshot;
    },
    existingClaims: async (orderId) => {
      const { data } = await admin.from("customer_claims").select("type, status, amount_cents").eq("order_id", orderId);
      return (data ?? []).map((row): ExistingClaim => ({
        type: row.type as ExistingClaim["type"],
        status: row.status as ExistingClaim["status"],
        amountCents: typeof row.amount_cents === "number" ? row.amount_cents : null,
      }));
    },
    insertClaim: async (row) => {
      const { data, error } = await admin.from("customer_claims").insert({
        order_id: row.orderId,
        user_id: row.userId,
        type: row.type,
        amount_cents: row.amountCents,
        details: row.details,
        photo_paths: row.photoPaths,
        photo_meta: row.photoMeta,
        delivered_at: row.deliveredAt,
        eligible_until: row.eligibleUntil,
        status: row.status,
      }).select("id").single();
      if (error || !data) throw new Error("claim");
      return { id: data.id as string };
    },
    now: () => new Date(),
  };
}

serve("claims-triage", async (req) => {
  const limited = await rateLimit(req, "claims-triage");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, 405);
  try {
    const db = userClient(req);
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await db.auth.getUser(token);
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    const result = await handleClaimsTriage(user ? { id: user.id } : null, body, storeFor(adminClient()));
    return json(result.body, result.status);
  } catch (e) {
    caught(req, e);
    console.error("claims-triage failed", e instanceof Error ? e.message : "unknown");
    return json({ ok: false, code: "unavailable", message: "Could not send that right now" }, 500);
  }
});
