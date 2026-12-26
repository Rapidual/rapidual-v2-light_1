import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { loadCoRouteSettings, prepareHostedCoRoute } from "../_shared/coRouteHosted.ts";
import { returnOrderIds, withHostedPickupDates } from "../_shared/pickupDates.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { createMatrixGate } from "../_shared/routingMatrix.ts";
import {
  attachStoredPickupWindows,
  MIN_ETA_SAMPLES,
  optimizeRoute,
  pickupWindowsFromSettings,
  planCoRoute,
  ROUTING_API_VERSION,
  WASHHQ_PLACEHOLDER,
  type CoRouteHeld,
  type EtaModel,
  type RoutingStop,
  type Vehicle,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "optimize-driver-route");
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

  const body = await req.json() as {
    driver_id?: string;
    service_date?: string;
    persist?: boolean;
    stops?: RoutingStop[];
    vehicle?: Vehicle;
  };
  if (!body.driver_id || !body.service_date) return json({ error: "driver_id and service_date required" }, 400);

  const { data: depot } = await adminClient.from("depots").select("lat,lng,is_placeholder").eq("id", "washhq").maybeSingle();
  const depotPoint = depot?.lat != null && depot?.lng != null
    ? { lat: depot.lat as number, lng: depot.lng as number }
    : WASHHQ_PLACEHOLDER;

  let stops = body.stops ?? [];
  if (stops.length === 0) {
    const { data: rows } = await adminClient
      .from("stops")
      .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,retailer_id,store_id,expected_bag_count,parcel_count,completed_at")
      .eq("assigned_driver_id", body.driver_id)
      .eq("service_date", body.service_date)
      .order("seq");
    stops = (rows ?? []).flatMap((row) => {
      if (row.lat == null || row.lng == null) return [];
      const kind = row.kind as RoutingStop["kind"];
      return [{
        id: row.id as string,
        kind,
        lat: row.lat as number,
        lng: row.lng as number,
        units: (row.expected_bag_count ?? row.parcel_count ?? 1) as number,
        orderId: row.order_id ?? undefined,
        retailOrderId: row.retail_order_id ?? undefined,
        shopOrderId: row.shop_order_id ?? undefined,
        retailerId: row.retailer_id ?? row.store_id ?? undefined,
        storeId: row.store_id ?? undefined,
        status: row.status,
        seq: row.seq,
        completedAt: (row.completed_at as string | null) ?? null,
      }];
    });
  }

  const returnIds = returnOrderIds(stops);
  if (returnIds.length > 0) {
    const { data: pickupRows, error } = await adminClient
      .from("stops")
      .select("order_id,service_date")
      .in("order_id", returnIds)
      .eq("kind", "laundry_pickup");
    if (!error) stops = withHostedPickupDates(stops, pickupRows);
  }

  const pickupOrderIds = [...new Set(stops.flatMap((stop) => (
    stop.kind === "laundry_pickup" && stop.orderId && stop.windowStartMin == null && stop.windowEndMin == null ? [stop.orderId] : []
  )))];
  if (pickupOrderIds.length > 0) {
    const [ordersRes, jobsRes, settingsRes] = await Promise.all([
      adminClient.from("orders").select("id,scheduled_for").in("id", pickupOrderIds),
      adminClient.from("jobs").select("order_id,mode").in("order_id", pickupOrderIds).eq("mode", "on_demand"),
      adminClient.from("app_settings").select("value").eq("key", "pickup_windows").maybeSingle(),
    ]);
    // A failed read leaves those pickups untimed. Do not guess a window.
    if (!ordersRes.error && !jobsRes.error && !settingsRes.error) {
      const scheduledForByOrder = new Map<string, string>();
      for (const order of ordersRes.data ?? []) {
        if (typeof order.id === "string" && typeof order.scheduled_for === "string") {
          scheduledForByOrder.set(order.id, order.scheduled_for);
        }
      }
      const onDemandOrderIds = new Set<string>();
      for (const job of jobsRes.data ?? []) {
        if (typeof job.order_id === "string") onDemandOrderIds.add(job.order_id);
      }
      stops = attachStoredPickupWindows(stops, {
        scheduledForByOrder,
        onDemandOrderIds,
        windows: pickupWindowsFromSettings(settingsRes.data?.value),
      });
    }
  }

  const vehicle: Vehicle = body.vehicle ?? {
    bags: 40,
    parcels: 16,
    shiftStartMin: 8 * 60,
    shiftEndMin: 18 * 60,
  };
  const coRoute = await loadCoRouteSettings(adminClient);
  let held: CoRouteHeld[] = [];
  if (coRoute.enabled) {
    const prepared = await prepareHostedCoRoute(adminClient, stops, body.service_date, coRoute);
    stops = prepared.stops;
    held = prepared.held;
  }
  const points = [{ id: "__depot__", ...depotPoint }, ...stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng }))];
  const matrix = await createMatrixGate(adminClient).matrixFor(points, blankToNull(Deno.env.get("MAPBOX_SERVER_TOKEN")));
  const { data: modelRows } = await adminClient.from("routing_eta_model").select("kind,zip,tod,service_min,drive_factor,samples,source");
  const sampleCount = modelRows?.reduce((sum, row) => sum + Number(row.samples), 0) ?? 0;
  const etaModel: EtaModel | null = modelRows && modelRows.length > 0 && sampleCount >= MIN_ETA_SAMPLES
    ? {
      source: modelRows[0]!.source === "hosted" ? "hosted" : "fixture",
      sampleCount,
      cells: modelRows.map((row) => ({
        kind: row.kind,
        zip: row.zip,
        tod: row.tod,
        serviceMin: Number(row.service_min),
        driveFactor: Number(row.drive_factor),
        samples: Number(row.samples),
      })),
    }
    : null;
  const plan = coRoute.enabled
    ? (planCoRoute({
      enabled: true,
      depot: depotPoint,
      stops,
      vehicle,
      serviceDate: body.service_date,
      settings: coRoute,
      matrix,
      etaModel,
    }).plan ?? optimizeRoute({
      depot: depotPoint,
      stops,
      vehicle,
      serviceDate: body.service_date,
      matrix,
      etaModel,
    }))
    : optimizeRoute({
      depot: depotPoint,
      stops,
      vehicle,
      serviceDate: body.service_date,
      matrix,
      etaModel,
    });

  let persisted = false;
  if (body.persist !== false) {
    const { data: saved, error } = await adminClient.from("route_plans").upsert({
      driver_id: body.driver_id,
      service_date: body.service_date,
      depot_lat: depotPoint.lat,
      depot_lng: depotPoint.lng,
      depot_placeholder: depot?.is_placeholder !== false,
      matrix_source: plan.matrixSource,
      distance_m: Math.round(plan.distanceMeters),
      duration_s: Math.round(plan.durationSeconds),
      drive_s: Math.round(plan.driveSeconds),
      service_s: Math.round(plan.serviceSeconds),
      wait_s: Math.round(plan.waitSeconds),
      late_stops: plan.lateStops,
      on_time_stops: plan.onTimeStops,
      feasible: plan.feasible,
      computed_at: new Date().toISOString(),
    }, { onConflict: "driver_id,service_date" }).select("id").maybeSingle();
    if (!error && saved?.id) {
      await adminClient.from("route_plan_stops").delete().eq("plan_id", saved.id);
      const uuid = /^[0-9a-f-]{36}$/i;
      const { error: stopError } = await adminClient.from("route_plan_stops").insert(plan.sequence.map((stop) => ({
        plan_id: saved.id,
        seq: stop.seq,
        stop_id: uuid.test(stop.id) ? stop.id : null,
        kind: stop.kind,
        eta_min: stop.etaMin,
        wait_min: stop.waitMin,
        late_min: stop.lateMin,
        leg_meters: Math.round(stop.legMeters),
        leg_seconds: Math.round(stop.legSeconds),
        load_bags: stop.loadBags,
        load_parcels: stop.loadParcels,
      })));
      persisted = !stopError;
    }
  }

  return json({
    contract: ROUTING_API_VERSION,
    plan,
    persisted,
    customer_metrics: depot?.is_placeholder === false ? "ready" : "coming_soon",
    coroute_enabled: coRoute.enabled,
    held,
  });
});
