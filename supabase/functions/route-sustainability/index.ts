import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { loadCoRouteSettings, prepareHostedCoRoute } from "../_shared/coRouteHosted.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { createMatrixGate } from "../_shared/routingMatrix.ts";
import {
  attachStoredPickupWindows,
  MIN_ETA_SAMPLES,
  ocPilotDay,
  PILOT_DEPOT,
  PILOT_VEHICLE,
  pickupWindowsFromSettings,
  routeSustainability,
  ROUTING_API_VERSION,
  WASHHQ_PLACEHOLDER,
  type EtaModel,
  type HostedReplayStop,
  type RouteSustainability,
  type RoutingStop,
  type TravelMatrix,
  type Vehicle,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function stopFromRow(row: Record<string, unknown>): HostedReplayStop | null {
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
    retailerId: ((row.retailer_id ?? row.store_id) as string | null) ?? undefined,
    storeId: (row.store_id as string | null) ?? undefined,
    status: (row.status as string | null) ?? undefined,
    seq: (row.seq as number | null) ?? undefined,
    zip: (row.zip as string | null) ?? undefined,
    driverId: (row.assigned_driver_id as string | null) ?? null,
  };
}

function fixtureReport(): RouteSustainability {
  const day = ocPilotDay();
  const report = routeSustainability({
    serviceDate: day.serviceDate,
    stops: day.stops,
    depot: PILOT_DEPOT,
    vehicle: PILOT_VEHICLE,
    placeholder: true,
    fixture: true,
  });
  if (!report) throw new Error("OC fixture has no stops");
  return report;
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "route-sustainability");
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
    fixture?: string;
    service_date?: string;
    persist?: boolean;
    vehicle?: Vehicle;
  };
  if (body.fixture && body.fixture !== "oc-pilot-day") {
    return json({ error: "unknown fixture" }, 400);
  }
  if (!body.fixture && !body.service_date) {
    return json({ error: "service_date or fixture required" }, 400);
  }

  const fixture = fixtureReport();
  if (body.fixture === "oc-pilot-day" && !body.service_date) {
    return json({
      contract: ROUTING_API_VERSION,
      source: "fixture",
      fixture: true,
      persisted: false,
      customer_metrics: "coming_soon",
      customerMilesSaved: null,
      customerCo2Kg: null,
      routes: [fixture],
      fixtureReport: fixture,
    });
  }

  const serviceDate = body.service_date!;
  const { data: depot } = await adminClient.from("depots").select("lat,lng,is_placeholder").eq("id", "washhq").maybeSingle();
  const depotPoint = depot?.lat != null && depot?.lng != null
    ? { lat: depot.lat as number, lng: depot.lng as number }
    : WASHHQ_PLACEHOLDER;
  const placeholder = depot?.is_placeholder !== false;
  const customerMetrics = placeholder ? "coming_soon" : "ready";
  const vehicle: Vehicle = body.vehicle ?? {
    bags: 40,
    parcels: 16,
    shiftStartMin: 8 * 60,
    shiftEndMin: 18 * 60,
  };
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
  const token = blankToNull(Deno.env.get("MAPBOX_SERVER_TOKEN"));
  const gate = createMatrixGate(adminClient);

  async function matrixFor(stops: RoutingStop[]): Promise<TravelMatrix> {
    const points = [{ id: "__depot__", ...depotPoint }, ...stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng }))];
    return gate.matrixFor(points, token);
  }

  const { data: rows } = await adminClient
    .from("stops")
    .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,retailer_id,store_id,expected_bag_count,parcel_count,assigned_driver_id,zip")
    .eq("service_date", serviceDate)
    .order("seq");
  const loaded = (rows ?? []).flatMap((row) => {
    const stop = stopFromRow(row as Record<string, unknown>);
    return stop ? [stop] : [];
  });

  if (loaded.length === 0) {
    return json({
      contract: ROUTING_API_VERSION,
      serviceDate,
      source: "hosted",
      fixture: false,
      persisted: false,
      customer_metrics: customerMetrics,
      customerMilesSaved: null,
      customerCo2Kg: null,
      combinedMiles: null,
      milesSaved: null,
      co2Kg: null,
      routes: [],
      gap: "no hosted stops with coordinates on this service date",
      fixtureReport: fixture,
    });
  }

  const pickupOrderIds = [...new Set(loaded.flatMap((stop) => stop.kind === "laundry_pickup" && stop.orderId ? [stop.orderId] : []))];
  const scheduledForByOrder = new Map<string, string>();
  const onDemandOrderIds = new Set<string>();
  let windows = pickupWindowsFromSettings(null);
  if (pickupOrderIds.length > 0) {
    const [ordersRes, jobsRes, settingsRes] = await Promise.all([
      adminClient.from("orders").select("id,scheduled_for").in("id", pickupOrderIds),
      adminClient.from("jobs").select("order_id,mode").in("order_id", pickupOrderIds).eq("mode", "on_demand"),
      adminClient.from("app_settings").select("value").eq("key", "pickup_windows").maybeSingle(),
    ]);
    if (!ordersRes.error && !jobsRes.error && !settingsRes.error) {
      for (const order of ordersRes.data ?? []) {
        if (typeof order.id === "string" && typeof order.scheduled_for === "string") {
          scheduledForByOrder.set(order.id, order.scheduled_for);
        }
      }
      for (const job of jobsRes.data ?? []) {
        if (typeof job.order_id === "string") onDemandOrderIds.add(job.order_id);
      }
      windows = pickupWindowsFromSettings(settingsRes.data?.value);
    }
  }
  let hostedStops = attachStoredPickupWindows(loaded, { scheduledForByOrder, onDemandOrderIds, windows });
  const coRoute = await loadCoRouteSettings(adminClient);
  if (coRoute.enabled) {
    const prepared = await prepareHostedCoRoute(adminClient, hostedStops, serviceDate, coRoute);
    const kept = new Set(prepared.stops.map((stop) => stop.id));
    hostedStops = hostedStops.flatMap((stop) => {
      if (!kept.has(stop.id)) return [];
      const next = prepared.stops.find((row) => row.id === stop.id);
      return [{ ...stop, ...next, driverId: stop.driverId }];
    });
  }

  const byDriver = new Map<string, RoutingStop[]>();
  for (const stop of hostedStops) {
    const key = stop.driverId ?? "";
    const list = byDriver.get(key) ?? [];
    list.push(stop);
    byDriver.set(key, list);
  }

  const routes: RouteSustainability[] = [];
  for (const [key, stops] of byDriver) {
    const report = routeSustainability({
      driverId: key.length > 0 ? key : null,
      serviceDate,
      stops,
      depot: depotPoint,
      vehicle,
      placeholder,
      fixture: false,
      matrix: await matrixFor(stops),
      etaModel,
    });
    if (report) routes.push(report);
  }

  let persisted = false;
  if (body.persist !== false && routes.length > 0) {
    const keep = new Set(routes.map((route) => route.driverId ?? ""));
    const { data: existing } = await adminClient
      .from("route_sustainability")
      .select("driver_key")
      .eq("service_date", serviceDate);
    const stale = (existing ?? [])
      .map((row) => row.driver_key as string)
      .filter((key) => !keep.has(key));
    if (stale.length > 0) {
      await adminClient.from("route_sustainability").delete().eq("service_date", serviceDate).in("driver_key", stale);
    }
    const { error } = await adminClient.from("route_sustainability").upsert(routes.map((route) => ({
      driver_key: route.driverId ?? "",
      driver_id: route.driverId,
      service_date: serviceDate,
      depot_placeholder: placeholder,
      matrix_source: route.matrixSource,
      combined_m: route.combinedMeters,
      laundry_only_m: route.laundryOnlyMeters,
      retail_only_m: route.retailOnlyMeters,
      saved_m: route.laundryOnlyMeters + route.retailOnlyMeters - route.combinedMeters,
      combined_miles: route.combinedMiles,
      laundry_only_miles: route.laundryOnlyMiles,
      retail_only_miles: route.retailOnlyMiles,
      miles_saved: route.milesSaved,
      co2_kg: route.co2Kg,
      computed_at: new Date().toISOString(),
    })), { onConflict: "driver_key,service_date" });
    persisted = !error;
  }

  return json({
    contract: ROUTING_API_VERSION,
    serviceDate,
    source: "hosted",
    fixture: false,
    persisted,
    customer_metrics: customerMetrics,
    customerMilesSaved: placeholder ? null : routes.reduce((sum, route) => sum + route.milesSaved, 0),
    customerCo2Kg: placeholder ? null : Number(routes.reduce((sum, route) => sum + route.co2Kg, 0).toFixed(2)),
    routes,
    fixtureReport: fixture,
  });
});
