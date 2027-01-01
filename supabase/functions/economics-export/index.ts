import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import {
  authorizeEconomicsAdmin,
  buildSnapshot,
  contributionForOrders,
  dailyCsv,
  flagEnabled,
  ordersCsv,
  rollupRange,
  scoreCohorts,
  scoreCombinedRoutes,
  zipCsv,
  type ExportAudience,
  type ExportFormat,
} from "../../../packages/economics/src/index.ts";
import { loadAssumptions, loadOrders, loadRouteDays, loadSustainability } from "./load.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function asDate(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function csvResponse(body: string, filename: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

serve("economics-export", async (req) => {
  const limited = await rateLimit(req, "economics-export");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const adminClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const gate = await authorizeEconomicsAdmin(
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
  if (!gate.ok) return json({ error: gate.error }, gate.status);

  const { data: flagRow } = await adminClient.from("app_settings").select("value").eq("key", "unit_economics_engine").maybeSingle();
  if (!flagEnabled(flagRow?.value)) {
    return json({ error: "unit_economics_engine is off", enabled: false }, 403);
  }

  const body = await req.json().catch(() => ({})) as {
    action?: string;
    from?: string;
    to?: string;
    format?: string;
    audience?: string;
    report?: string;
  };
  const from = asDate(body.from);
  const to = asDate(body.to);
  if (!from || !to || from > to) return json({ error: "from and to must be YYYY-MM-DD, and from cannot be after to" }, 400);

  const format: ExportFormat = body.format === "csv" ? "csv" : "json";
  const audience: ExportAudience = body.audience === "accounting" ? "accounting" : "investor";
  const action = body.action === "refresh" ? "refresh" : "export";

  const [assumptions, orders, routeDays, sustainability] = await Promise.all([
    loadAssumptions(adminClient, to),
    loadOrders(adminClient, to),
    loadRouteDays(adminClient, from, to),
    loadSustainability(adminClient, from, to),
  ]);

  const lines = contributionForOrders(orders.filter((order) => order.paid || (order.kind === "laundry" && order.rewashOf)), assumptions);
  const daily = rollupRange({ from, to, orders, assumptions, routeDays, sustainability });
  const cohorts = scoreCohorts({ asOf: to, orders, lines, assumptions });
  const routes = scoreCombinedRoutes(routeDays, sustainability);

  let persisted = 0;
  if (action === "refresh") {
    for (const row of daily) {
      const { error } = await adminClient.rpc("upsert_economics_daily_rollup", {
        p_service_date: row.serviceDate,
        p_orders: row.orders,
        p_gmv_cents: row.gmvCents,
        p_net_revenue_cents: row.netRevenueCents,
        p_total_costs_cents: row.totalCostsCents,
        p_contribution_margin_cents: row.contributionMarginCents,
        p_combined_route_share: row.combinedRouteShare,
        p_active_zips: row.activeZips,
        p_co2_grams_saved: row.co2GramsSaved,
        p_co2_status: row.co2Status,
        p_missing_inputs: row.missingInputs,
      });
      if (!error) persisted += 1;
    }
  }

  if (format === "csv") {
    const report = body.report === "daily" ? "daily" : body.report === "zips" ? "zips" : "orders";
    if (report === "daily") return csvResponse(dailyCsv(daily), `rapidual-economics-daily-${from}-${to}.csv`);
    if (report === "zips") {
      const snapshot = buildSnapshot({
        generatedFor: to, from, to, audience, assumptions, lines, orders, daily, cohorts, routes,
      });
      return csvResponse(zipCsv(snapshot), `rapidual-economics-zips-${from}-${to}.csv`);
    }
    return csvResponse(ordersCsv(lines, orders, audience), `rapidual-economics-orders-${from}-${to}.csv`);
  }

  const snapshot = buildSnapshot({
    generatedFor: to,
    from,
    to,
    audience,
    assumptions,
    lines,
    orders,
    daily,
    cohorts,
    routes,
  });
  return new Response(`${JSON.stringify({ ...snapshot, persisted, enabled: true }, null, 2)}\n`, {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
