import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeReoptimize } from "../_shared/routingAuth.ts";
import {
  decideStopEvent,
  GEOFENCE_METERS,
  learnerReady,
  learnEtaModel,
  MIN_ETA_SAMPLES,
  parseObservedAt,
  ROUTING_API_VERSION,
  todBucket,
  type EtaObservation,
  type RoutingStopKind,
  type StopEventInput,
  type StopEventKind,
  type StopEventSource,
} from "../../../packages/routing/src/index.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const KINDS = new Set(["arrive", "depart"]);
const SOURCES = new Set(["geofence", "tap"]);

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

function sameInstant(a: string | null, b: string | null): boolean {
  if (!a || !b) return a === b;
  return Date.parse(a) === Date.parse(b);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!req.headers.get("Authorization")) return json({ error: "admin or own driver only" }, 401);

  const adminClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const body = await req.json() as {
    driver_id?: string;
    events?: Array<Record<string, unknown>>;
    stop_id?: string;
    kind?: string;
    source?: string;
    client_event_id?: string;
    observed_at?: string;
    lat?: number;
    lng?: number;
    queued?: boolean;
  };

  const caller = await authorizeReoptimize(
    req.headers.get("Authorization"),
    body.driver_id,
    async (authorization) => {
      const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: authorization } },
        auth: { persistSession: false },
      });
      const { data: { user } } = await userClient.auth.getUser();
      return user ? { id: user.id } : null;
    },
    async (userId) => {
      const { data } = await adminClient.from("profiles").select("is_admin,is_driver").eq("id", userId).maybeSingle();
      if (!data) return null;
      return { isAdmin: data.is_admin === true, isDriver: data.is_driver === true };
    },
  );
  if (!caller.ok) return json({ error: "admin or own driver only" }, 401);

  const rawEvents = body.events ?? [{
    stop_id: body.stop_id,
    kind: body.kind,
    source: body.source,
    client_event_id: body.client_event_id,
    observed_at: body.observed_at,
    lat: body.lat,
    lng: body.lng,
    queued: body.queued,
  }];
  if (rawEvents.length === 0) return json({ error: "events required" }, 400);

  const { data: setting } = await adminClient.from("app_settings").select("value").eq("key", "routing_arrival").maybeSingle();
  const geofenceMeters = typeof setting?.value?.geofence_m === "number" ? setting.value.geofence_m as number : GEOFENCE_METERS;

  const results = [];
  const ordered = rawEvents.slice().sort((a, b) => String(a.observed_at ?? "").localeCompare(String(b.observed_at ?? "")));
  for (const raw of ordered) {
    const input: StopEventInput = {
      stopId: String(raw.stop_id ?? ""),
      kind: String(raw.kind ?? "") as StopEventKind,
      source: String(raw.source ?? "") as StopEventSource,
      clientEventId: String(raw.client_event_id ?? ""),
      observedAt: String(raw.observed_at ?? ""),
      lat: typeof raw.lat === "number" ? raw.lat : null,
      lng: typeof raw.lng === "number" ? raw.lng : null,
      queued: raw.queued === true,
    };
    if (!input.stopId || !KINDS.has(input.kind) || !SOURCES.has(input.source)) {
      results.push({ stop_id: input.stopId, ok: false, reason: "stop_id, kind, and source required", arrived_at: null, departed_at: null, idempotent: false });
      continue;
    }

    const { data: prior } = await adminClient.from("routing_stop_events").select("stop_id,recorded").eq("client_event_id", input.clientEventId).maybeSingle();
    if (prior?.recorded) {
      const { data: stop } = await adminClient.from("stops").select("arrived_at,departed_at").eq("id", prior.stop_id).maybeSingle();
      results.push({
        stop_id: prior.stop_id,
        ok: true,
        reason: "client_event_id already recorded",
        arrived_at: stop?.arrived_at ?? null,
        departed_at: stop?.departed_at ?? null,
        idempotent: true,
      });
      continue;
    }

    const { data: stop } = await adminClient
      .from("stops")
      .select("id,assigned_driver_id,lat,lng,arrived_at,departed_at,status")
      .eq("id", input.stopId)
      .maybeSingle();
    if (!stop) {
      results.push({ stop_id: input.stopId, ok: false, reason: "stop not found", arrived_at: null, departed_at: null, idempotent: false });
      continue;
    }

    const stored = {
      arrivedAt: stop.arrived_at as string | null,
      departedAt: stop.departed_at as string | null,
    };
    const decision = decideStopEvent(input, {
      stopId: stop.id as string,
      assignedDriverId: stop.assigned_driver_id as string | null,
      lat: stop.lat as number | null,
      lng: stop.lng as number | null,
      arrivedAt: stored.arrivedAt,
      departedAt: stored.departedAt,
      status: stop.status as string | null,
    }, {
      callerId: caller.userId,
      isAdmin: caller.role === "admin",
      geofenceMeters,
    });

    if (!decision.ok) {
      results.push({
        stop_id: input.stopId,
        ok: false,
        reason: decision.reason,
        arrived_at: stored.arrivedAt,
        departed_at: stored.departedAt,
        idempotent: false,
      });
      continue;
    }

    if (decision.write) {
      const patch = input.kind === "arrive"
        ? { arrived_at: decision.arrivedAt }
        : { departed_at: decision.departedAt };
      const column = input.kind === "arrive" ? "arrived_at" : "departed_at";
      const { error: updateError } = await adminClient.from("stops").update(patch).eq("id", input.stopId).is(column, null);
      if (updateError) {
        results.push({
          stop_id: input.stopId,
          ok: false,
          reason: "time was not stored",
          arrived_at: stored.arrivedAt,
          departed_at: stored.departedAt,
          idempotent: false,
        });
        continue;
      }
    }

    const { data: after } = await adminClient.from("stops").select("arrived_at,departed_at").eq("id", input.stopId).maybeSingle();
    const arrivedAt = (after?.arrived_at as string | null) ?? null;
    const departedAt = (after?.departed_at as string | null) ?? null;
    const kept = input.kind === "arrive" ? arrivedAt : departedAt;
    const proposed = input.kind === "arrive" ? decision.arrivedAt : decision.departedAt;
    if (!kept) {
      results.push({
        stop_id: input.stopId,
        ok: false,
        reason: "time was not stored",
        arrived_at: arrivedAt,
        departed_at: departedAt,
        idempotent: false,
      });
      continue;
    }

    const firstWriterWon = decision.write && !sameInstant(kept, proposed);
    const observed = parseObservedAt(input.observedAt);
    const { error: insertError } = await adminClient.from("routing_stop_events").insert({
      client_event_id: input.clientEventId,
      stop_id: input.stopId,
      driver_id: stop.assigned_driver_id,
      kind: input.kind,
      source: input.source,
      observed_at: observed.ok ? observed.iso : input.observedAt,
      lat: input.lat,
      lng: input.lng,
      queued: input.queued === true,
      recorded: true,
      reason: firstWriterWon
        ? (input.kind === "arrive" ? "arrival already recorded" : "departure already recorded")
        : decision.reason,
    });
    if (insertError) {
      const { data: raced } = await adminClient.from("routing_stop_events").select("stop_id,recorded").eq("client_event_id", input.clientEventId).maybeSingle();
      if (!raced?.recorded) {
        results.push({
          stop_id: input.stopId,
          ok: false,
          reason: "event was not stored",
          arrived_at: arrivedAt,
          departed_at: departedAt,
          idempotent: false,
        });
        continue;
      }
    }

    results.push({
      stop_id: input.stopId,
      ok: true,
      reason: firstWriterWon
        ? (input.kind === "arrive" ? "arrival already recorded" : "departure already recorded")
        : decision.reason,
      arrived_at: arrivedAt,
      departed_at: departedAt,
      idempotent: decision.idempotent || firstWriterWon,
    });
  }

  const { data: readyStops } = await adminClient
    .from("stops")
    .select("id,kind,service_date,assigned_driver_id,arrived_at,completed_at,order_id,retail_order_id,shop_order_id")
    .eq("status", "completed")
    .not("arrived_at", "is", null)
    .not("completed_at", "is", null);
  const observations: EtaObservation[] = [];
  for (const stop of readyStops ?? []) {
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
    const { data: planned } = await adminClient.from("route_plan_stops").select("eta_min,leg_seconds").eq("stop_id", stop.id).order("seq").limit(1).maybeSingle();
    if (planned?.eta_min == null) continue;
    const arrival = laMinutes(stop.arrived_at as string);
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
      actualDriveMin: null,
      source: "hosted",
    });
  }

  const ready = learnerReady(observations.length, MIN_ETA_SAMPLES);
  let learnerPersisted = false;
  if (ready) {
    const model = learnEtaModel(observations);
    await adminClient.from("routing_eta_samples").delete().eq("source", "hosted");
    const { error: sampleError } = await adminClient.from("routing_eta_samples").insert(observations.map((row) => ({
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
    if (!sampleError && model.cells.length > 0) {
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
      learnerPersisted = !modelError;
    }
  }

  return json({
    contract: ROUTING_API_VERSION,
    results,
    hosted_samples: observations.length,
    min_samples: MIN_ETA_SAMPLES,
    learner_ready: ready,
    learner_persisted: learnerPersisted,
    geofence_m: geofenceMeters,
  });
});
