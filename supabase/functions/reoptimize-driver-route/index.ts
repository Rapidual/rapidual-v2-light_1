import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { applyHostedCoRouteWindows, loadCoRouteSettings } from "../_shared/coRouteHosted.ts";
import { returnOrderIds, withHostedPickupDates } from "../_shared/pickupDates.ts";
import { authorizeReoptimize, DEFAULT_REOPT_VEHICLE } from "../_shared/routingAuth.ts";
import { createMatrixGate } from "../_shared/routingMatrix.ts";
import {
  attachStoredPickupWindows,
  fallbackMatrix,
  pickupWindowsFromSettings,
  reoptimizeRoute,
  ROUTING_API_VERSION,
  WASHHQ_PLACEHOLDER,
  type ReoptTrigger,
  type RoutePlan,
  type RoutingStop,
  type Vehicle,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const TRIGGERS = new Set(["added", "skipped", "late", "completed"]);

function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "reoptimize-driver-route");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const adminClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  if (!req.headers.get("Authorization")) return json({ error: "admin or own driver only" }, 401);
  const body = await req.json() as {
    driver_id?: string;
    service_date?: string;
    trigger?: string;
    now_min?: number;
    current_stop_id?: string | null;
    origin?: { lat: number; lng: number } | null;
    cached_plan?: RoutePlan | null;
    offline?: boolean;
    persist?: boolean;
    stops?: RoutingStop[];
    vehicle?: Vehicle;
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

  if (!body.driver_id || !body.service_date) return json({ error: "driver_id and service_date required" }, 400);
  if (!body.trigger || !TRIGGERS.has(body.trigger)) return json({ error: "trigger must be added, skipped, late, or completed" }, 400);
  if (typeof body.now_min !== "number") return json({ error: "now_min required" }, 400);

  const driverCaller = caller.role === "driver";

  const { data: depot } = await adminClient.from("depots").select("lat,lng,is_placeholder").eq("id", "washhq").maybeSingle();
  const depotPoint = depot?.lat != null && depot?.lng != null
    ? { lat: depot.lat as number, lng: depot.lng as number }
    : WASHHQ_PLACEHOLDER;

  let stops = driverCaller ? [] : (body.stops ?? []);
  if (stops.length === 0) {
    const { data: rows } = await adminClient
      .from("stops")
      .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,retailer_id,store_id,expected_bag_count,parcel_count,completed_at")
      .eq("assigned_driver_id", body.driver_id)
      .eq("service_date", body.service_date)
      .order("seq");
    stops = (rows ?? []).flatMap((row) => {
      if (row.lat == null || row.lng == null) return [];
      return [{
        id: row.id as string,
        kind: row.kind as RoutingStop["kind"],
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

  const coRoute = await loadCoRouteSettings(adminClient);
  if (coRoute.enabled) {
    stops = await applyHostedCoRouteWindows(adminClient, stops, body.service_date!, coRoute);
  }

  const vehicle: Vehicle = driverCaller
    ? { ...DEFAULT_REOPT_VEHICLE }
    : (body.vehicle ?? { ...DEFAULT_REOPT_VEHICLE });

  const offline = body.offline === true;
  const points = [
    { id: "__depot__", ...depotPoint },
    ...(body.origin ? [{ id: "__origin__", lat: body.origin.lat, lng: body.origin.lng }] : []),
    ...stops.filter((stop) => stop.status !== "exception" && stop.status !== "skipped").map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng })),
  ];
  const matrix = offline
    ? fallbackMatrix(points)
    : await createMatrixGate(adminClient).matrixFor(points, blankToNull(Deno.env.get("MAPBOX_SERVER_TOKEN")));

  const result = reoptimizeRoute({
    depot: depotPoint,
    stops,
    vehicle,
    serviceDate: body.service_date,
    nowMin: body.now_min,
    trigger: body.trigger as ReoptTrigger,
    currentStopId: body.current_stop_id,
    origin: body.origin,
    cachedPlan: body.cached_plan,
    matrix,
    offline: offline || matrix.source === "fallback",
  });

  let persisted = false;
  if ((driverCaller || body.persist !== false) && result.plan.sequence.length > 0) {
    const plan = result.plan;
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
    plan: result.plan,
    persisted,
    customer_metrics: depot?.is_placeholder === false ? "ready" : "coming_soon",
    trigger: result.trigger,
    kept_current: result.keptCurrent,
    reordered: result.reordered,
    offline: result.offline,
    stable_etas: result.stableEtas,
    remaining_ids: result.remainingIds,
    coroute_enabled: coRoute.enabled,
  });
});
