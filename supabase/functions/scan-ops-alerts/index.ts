import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { ROUTING_API_VERSION } from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "scan-ops-alerts");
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

  const body = await req.json().catch(() => ({})) as { persist?: boolean; resolved?: boolean };
  const persist = body.persist !== false;

  let scan: Record<string, unknown> = {
    written: 0,
    open: 0,
    enabled: false,
    auto_scan: false,
    offers_created: false,
  };
  if (persist) {
    const { data, error } = await adminClient.rpc("refresh_ops_alerts");
    if (error) return json({ error: "scan failed" }, 500);
    if (data && typeof data === "object") scan = data as Record<string, unknown>;
  }

  const { data: enabledRow } = await adminClient.from("app_settings").select("value").eq("key", "ops_alerts").maybeSingle();
  const enabled = (enabledRow?.value as { enabled?: boolean } | null)?.enabled === true;

  const { data: alerts, error: readError } = await adminClient
    .from("ops_alerts")
    .select("id,fingerprint,kind,issue,details,status,resolved_at,order_id,retail_order_id,shop_order_id,stop_id,driver_id,customer_name,created_at")
    .eq("status", body.resolved === true ? "resolved" : "open")
    .order("created_at", { ascending: false })
    .limit(100);
  if (readError) return json({ error: "reports failed" }, 500);

  return json({
    contract: ROUTING_API_VERSION,
    enabled,
    auto_scan: false,
    persisted: persist,
    offers_created: false,
    open: scan.open ?? 0,
    written: persist ? (scan.written ?? 0) : 0,
    reports_rpc: "problem_reports",
    structured_rpc: "admin_reports",
    alerts: alerts ?? [],
  });
});
