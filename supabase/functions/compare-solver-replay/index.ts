import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import {
  compareSolverReplay,
  ocDemandDay,
  ocDemandDays,
  replaySolverDay,
  ROUTING_API_VERSION,
  routingSolverReplayEnabled,
  SOLVER_CONFIGS,
  solverConfig,
  type RoutingStop,
  type SolverConfigId,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function asDate(value: string | undefined): string | null {
  if (!value) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function stopFromRow(row: Record<string, unknown>): RoutingStop | null {
  if (row.lat == null || row.lng == null) return null;
  return {
    id: row.id as string,
    kind: row.kind as RoutingStop["kind"],
    lat: row.lat as number,
    lng: row.lng as number,
    units: (row.expected_bag_count ?? row.parcel_count ?? 1) as number,
    orderId: (row.order_id as string | null) ?? undefined,
    retailOrderId: (row.retail_order_id as string | null) ?? undefined,
    shopOrderId: (row.shop_order_id as string | null) ?? undefined,
    status: (row.status as string | null) ?? undefined,
    seq: (row.seq as number | null) ?? undefined,
    zip: (row.zip as string | null) ?? undefined,
  };
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "compare-solver-replay");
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

  const { data: setting } = await adminClient.from("app_settings").select("value").eq("key", "routing_solver_replay").maybeSingle();
  const enabled = routingSolverReplayEnabled(setting?.value);

  const body = await req.json().catch(() => ({})) as {
    fixture?: string;
    service_date?: string;
    stops?: RoutingStop[];
    baseline?: string;
    candidates?: string[];
  };

  if (body.service_date && !asDate(body.service_date)) return json({ error: "service_date must be YYYY-MM-DD" }, 400);

  let report = compareSolverReplay({
    enabled,
    baseline: (body.baseline as SolverConfigId | undefined) ?? undefined,
    candidates: body.candidates as SolverConfigId[] | undefined,
  });

  if (body.fixture && body.fixture !== "oc-demand-days") {
    const day = ocDemandDay(body.fixture);
    if (!day) return json({ error: "unknown fixture" }, 400);
    report = compareSolverReplay({
      enabled,
      days: [day],
      baseline: (body.baseline as SolverConfigId | undefined) ?? undefined,
      candidates: body.candidates as SolverConfigId[] | undefined,
    });
  }

  if (body.service_date) {
    let stops = body.stops ?? [];
    if (stops.length === 0) {
      const { data: rows } = await adminClient
        .from("stops")
        .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,expected_bag_count,parcel_count,zip")
        .eq("service_date", body.service_date);
      stops = (rows ?? []).flatMap((row) => {
        const stop = stopFromRow(row as Record<string, unknown>);
        return stop ? [stop] : [];
      });
    }
    const baseline = solverConfig(body.baseline ?? "optimize") ?? SOLVER_CONFIGS.optimize;
    const candidateIds = (body.candidates ?? ["dispatch-2", "dispatch-3"]).filter((id) => solverConfig(id));
    const supplied = { id: "supplied" as const, serviceDate: body.service_date, stops };
    const configs = [SOLVER_CONFIGS.naive, baseline, ...candidateIds.map((id) => solverConfig(id)!)];
    const unique = configs.filter((config, index) => configs.findIndex((row) => row.id === config.id) === index);
    const days = unique.map((config) => replaySolverDay({
      day: supplied,
      config,
      fixture: false,
    }));
    const baselineRow = days.find((row) => row.config.id === baseline.id)!;
    report = {
      enabled,
      fixture: false,
      persisted: false,
      offers_created: false,
      assignments_written: false,
      baselineConfig: baseline.id,
      candidateConfigs: candidateIds as SolverConfigId[],
      days,
      comparisons: candidateIds.flatMap((id) => {
        const candidate = days.find((row) => row.config.id === id);
        if (!candidate) return [];
        return [{
          dayId: "supplied" as const,
          serviceDate: body.service_date!,
          fixture: false,
          baseline: baselineRow,
          candidate,
          diff: {
            onTimePct: candidate.kpis.onTimePct == null || baselineRow.kpis.onTimePct == null
              ? null
              : Number((candidate.kpis.onTimePct - baselineRow.kpis.onTimePct).toFixed(1)),
            milesPerOrder: candidate.kpis.milesPerOrder == null || baselineRow.kpis.milesPerOrder == null
              ? null
              : Number((candidate.kpis.milesPerOrder - baselineRow.kpis.milesPerOrder).toFixed(2)),
            prop22NetMarginCents: candidate.kpis.prop22NetMarginCents == null || baselineRow.kpis.prop22NetMarginCents == null
              ? null
              : candidate.kpis.prop22NetMarginCents - baselineRow.kpis.prop22NetMarginCents,
            co2SavedKg: Number((candidate.kpis.co2SavedKg - baselineRow.kpis.co2SavedKg).toFixed(3)),
            miles: Number((candidate.kpis.miles - baselineRow.kpis.miles).toFixed(2)),
          },
        }];
      }),
      gates: [],
      passed: stops.length === 0 ? false : days.every((row) => row.kpis.feasible || row.config.id === "naive"),
    };
  }

  return json({
    contract: ROUTING_API_VERSION,
    enabled,
    reason: enabled ? "routing_solver_replay is on" : "routing_solver_replay is off",
    persisted: false,
    offers_created: false,
    assignments_written: false,
    fixture: report.fixture,
    passed: report.passed,
    baselineConfig: report.baselineConfig,
    candidateConfigs: report.candidateConfigs,
    days: report.days,
    comparisons: report.comparisons,
    gates: report.gates,
    known_fixtures: ["oc-demand-days", ...ocDemandDays().map((day) => day.id)],
  });
});
