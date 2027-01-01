import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

type Action = "kpis" | "daily" | "digest" | "generate";

serve("founder-ops-digest", async (req) => {
  const limited = await rateLimit(req, "founder-ops-digest");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const adminClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const allowed = await authorizeAdmin(
    req.headers.get("Authorization"),
    async (authorization) => {
      const caller = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: authorization } },
        auth: { persistSession: false },
      });
      const { data: { user } } = await caller.auth.getUser();
      return user ? { id: user.id } : null;
    },
    async (userId) => {
      const { data } = await adminClient.from("profiles").select("is_admin").eq("id", userId).maybeSingle();
      return data?.is_admin === true;
    },
  );
  if (!allowed) return json({ error: "admin only" }, 401);

  const { data: setting } = await adminClient.from("app_settings").select("value").eq("key", "founder_ops").maybeSingle();
  const enabled = (setting?.value as { enabled?: boolean } | null)?.enabled === true;
  const autoDigest = (setting?.value as { auto_digest?: boolean } | null)?.auto_digest === true;
  if (!enabled) {
    return json({ enabled: false, auto_digest: false, written: false });
  }

  const body = await req.json().catch(() => ({})) as { action?: Action; day?: string; days?: number };
  const action: Action = body.action === "daily" || body.action === "digest" || body.action === "generate"
    ? body.action
    : "kpis";
  const day = typeof body.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : null;

  if (action === "daily") {
    const days = typeof body.days === "number" ? body.days : 14;
    const { data, error } = await adminClient.rpc("founder_ops_daily", { p_days: days });
    if (error) return json({ error: "digest failed" }, 500);
    return json({ enabled: true, auto_digest: autoDigest, days: data });
  }

  const rpc = action === "generate"
    ? "generate_founder_ops_digest"
    : action === "digest"
    ? "founder_ops_digest"
    : "founder_ops_kpis";
  const { data, error } = await adminClient.rpc(rpc, day ? { p_day: day } : {});
  if (error) return json({ error: "digest failed" }, 500);
  return json({ enabled: true, auto_digest: autoDigest, [action]: data });
});
