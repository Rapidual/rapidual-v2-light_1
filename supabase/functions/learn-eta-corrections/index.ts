import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import {
  etaErrorReport,
  fixtureEtaObservations,
  learnerReady,
  learnEtaModel,
  MIN_ETA_SAMPLES,
  ROUTING_API_VERSION,
  todBucket,
  type EtaObservation,
  type RoutingStopKind,
} from "../../../packages/routing/src/index.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function laMinutes(iso: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

Deno.serve(async (req) => {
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

  const body = await req.json() as { use_fixture?: boolean; persist?: boolean };
  const observations: EtaObservation[] = [];

  const { data: stops } = await adminClient
    .from("stops")
    .select("id,kind,service_date,assigned_driver_id,arrived_at,completed_at,order_id,retail_order_id,shop_order_id")
    .eq("status", "completed")
    .not("arrived_at", "is", null)
    .not("completed_at", "is", null);

  for (const stop of stops ?? []) {
    let zip: string | null = null;
    if (stop.order_id) {
      const { data } = await adminClient.from("orders").select("zip").eq("id", stop.order_id).maybeSingle();
      zip = data?.zip ?? null;
    } else if (stop.retail_order_id) {
      const { data } = await adminClient.from("retail_orders").select("zip").eq("id", stop.retail_order_id).maybeSingle();
      zip = data?.zip ?? null;
    } else if (stop.shop_order_id) {
      const { data } = await adminClient.from("shop_orders").select("zip").eq("id", stop.shop_order_id).maybeSingle();
      zip = data?.zip ?? null;
    }
    if (!zip || !stop.arrived_at || !stop.completed_at) continue;
    const { data: planned } = await adminClient
      .from("route_plan_stops")
      .select("eta_min,leg_seconds")
      .eq("stop_id", stop.id)
      .order("seq")
      .limit(1)
      .maybeSingle();
    if (planned?.eta_min == null) continue;
    const arrival = laMinutes(stop.arrived_at as string);
    const previous = (stops ?? [])
      .filter((other) => other.assigned_driver_id === stop.assigned_driver_id && other.service_date === stop.service_date && other.completed_at && other.id !== stop.id && laMinutes(other.completed_at as string) <= arrival)
      .sort((a, b) => laMinutes(b.completed_at as string) - laMinutes(a.completed_at as string))[0];
    const actualDriveMin = previous?.completed_at ? arrival - laMinutes(previous.completed_at as string) : null;
    observations.push({
      stopId: stop.id as string,
      kind: stop.kind as RoutingStopKind,
      zip,
      tod: todBucket(arrival),
      serviceDate: stop.service_date as string,
      plannedEtaMin: Number(planned.eta_min),
      actualArrivalMin: arrival,
      actualCompleteMin: laMinutes(stop.completed_at as string),
      plannedServiceMin: 4,
      plannedDriveMin: planned.leg_seconds == null ? null : Number(planned.leg_seconds) / 60,
      actualDriveMin: actualDriveMin != null && actualDriveMin >= 0 ? actualDriveMin : null,
      source: "hosted",
    });
  }

  let gap: string | null = null;
  let used = observations;
  if (observations.length === 0) {
    gap = "No hosted completed stop has arrived_at, completed_at, a ZIP, and a planned ETA. Arrival is not stored on historical stops.";
    if (body.use_fixture === true) {
      used = fixtureEtaObservations();
      gap = "Fixture observations, not hosted completed stops. " + gap;
    }
  }

  const ready = body.use_fixture === true || learnerReady(observations.length, MIN_ETA_SAMPLES);
  const model = ready ? learnEtaModel(used) : { source: "default" as const, sampleCount: observations.length, cells: [] };
  const report = etaErrorReport(used, ready ? gap : (gap ?? `Need ${MIN_ETA_SAMPLES} hosted samples before the learner leaves the default clock. Have ${observations.length}.`));

  let persisted = false;
  if (ready && body.persist !== false && used.length > 0 && body.use_fixture !== true) {
    await adminClient.from("routing_eta_samples").delete().eq("source", "hosted");
    const { error: sampleError } = await adminClient.from("routing_eta_samples").insert(used.map((row) => ({
      stop_id: row.stopId,
      service_date: row.serviceDate,
      kind: row.kind,
      zip: row.zip,
      tod: row.tod,
      planned_eta_min: row.plannedEtaMin,
      actual_arrival_min: row.actualArrivalMin,
      actual_complete_min: row.actualCompleteMin,
      planned_service_min: row.plannedServiceMin,
      planned_drive_min: row.plannedDriveMin,
      actual_drive_min: row.actualDriveMin,
      source: row.source,
    })));
    if (!sampleError) {
      await adminClient.from("routing_eta_model").delete().neq("kind", "");
      const { error: modelError } = await adminClient.from("routing_eta_model").insert(model.cells.map((cell) => ({
        kind: cell.kind,
        zip: cell.zip,
        tod: cell.tod,
        service_min: cell.serviceMin,
        drive_factor: cell.driveFactor,
        samples: cell.samples,
        source: model.source,
        updated_at: new Date().toISOString(),
      })));
      persisted = !modelError;
    }
  }

  return json({
    contract: ROUTING_API_VERSION,
    model,
    report,
    hosted_samples: observations.length,
    min_samples: MIN_ETA_SAMPLES,
    learner_ready: ready && body.use_fixture !== true,
    persisted,
    customer_metrics: "coming_soon",
  });
});
