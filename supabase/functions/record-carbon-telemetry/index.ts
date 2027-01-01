import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { loadCoRouteSettings, prepareHostedCoRoute } from "../_shared/coRouteHosted.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { createMatrixGate } from "../_shared/routingMatrix.ts";
import {
  attachStoredPickupWindows,
  carbonTelemetry,
  MIN_ETA_SAMPLES,
  ocPilotDay,
  PILOT_DEPOT,
  PILOT_VEHICLE,
  pickupWindowsFromSettings,
  ROUTING_API_VERSION,
  WASHHQ_PLACEHOLDER,
  type CarbonTelemetry,
  type EtaModel,
  type HostedReplayStop,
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

function fixtureReport(): CarbonTelemetry {
  const day = ocPilotDay();
  const report = carbonTelemetry({
    serviceDate: day.serviceDate,
    stops: day.stops,
    depot: PILOT_DEPOT,
    vehicle: PILOT_VEHICLE,
    placeholder: true,
    enabled: false,
    fixture: true,
  });
  if (!report) throw new Error("OC fixture has no stops");
  return report;
}

function customerFields(placeholder: boolean, enabled: boolean, routes: CarbonTelemetry[]) {
  const ready = enabled && !placeholder;
  return {
    customer_metrics: ready ? "ready" as const : "coming_soon" as const,
    customerMilesSaved: ready ? Number(routes.reduce((sum, route) => sum + route.milesSaved, 0).toFixed(2)) : null,
    customerCo2Kg: ready ? Number(routes.reduce((sum, route) => sum + route.co2Kg, 0).toFixed(2)) : null,
  };
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "record-carbon-telemetry");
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

  const { data: flag } = await adminClient.from("app_settings").select("value").eq("key", "routing_carbon_telemetry").maybeSingle();
  const enabled = (flag?.value as { enabled?: boolean } | null)?.enabled === true;
  const fixture = fixtureReport();
  if (body.fixture === "oc-pilot-day" && !body.service_date) {
    return json({
      contract: ROUTING_API_VERSION,
      source: "fixture",
      fixture: true,
      persisted: false,
      enabled,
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
  const published = customerFields(placeholder, enabled, []);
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
      enabled,
      ...published,
      combinedMiles: null,
      soloMiles: null,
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

  const routes: CarbonTelemetry[] = [];
  for (const [key, stops] of byDriver) {
    const report = carbonTelemetry({
      driverId: key.length > 0 ? key : null,
      serviceDate,
      stops,
      depot: depotPoint,
      vehicle,
      placeholder,
      enabled,
      fixture: false,
      matrix: await matrixFor(stops),
      etaModel,
    });
    if (report) routes.push(report);
  }

  const laundryIds = [...new Set(routes.flatMap((route) => route.orders.filter((order) => order.kind === "laundry").map((order) => order.orderId)))];
  const retailIds = [...new Set(routes.flatMap((route) => route.orders.filter((order) => order.kind === "retail").map((order) => order.orderId)))];
  const shopIds = [...new Set(routes.flatMap((route) => route.orders.filter((order) => order.kind === "shop").map((order) => order.orderId)))];
  const owners = new Map<string, string>();
  if (laundryIds.length > 0) {
    const { data } = await adminClient.from("orders").select("id,user_id").in("id", laundryIds);
    for (const row of data ?? []) {
      if (typeof row.id === "string" && typeof row.user_id === "string") owners.set(`laundry:${row.id}`, row.user_id);
    }
  }
  if (retailIds.length > 0) {
    const { data } = await adminClient.from("retail_orders").select("id,user_id").in("id", retailIds);
    for (const row of data ?? []) {
      if (typeof row.id === "string" && typeof row.user_id === "string") owners.set(`retail:${row.id}`, row.user_id);
    }
  }
  if (shopIds.length > 0) {
    const { data } = await adminClient.from("shop_orders").select("id,user_id").in("id", shopIds);
    for (const row of data ?? []) {
      if (typeof row.id === "string" && typeof row.user_id === "string") owners.set(`shop:${row.id}`, row.user_id);
    }
  }

  let persisted = false;
  if (body.persist !== false && routes.length > 0) {
    const keepDrivers = new Set(routes.map((route) => route.driverId ?? ""));
    const { data: existingDays } = await adminClient
      .from("carbon_route_days")
      .select("driver_key")
      .eq("service_date", serviceDate);
    const staleDays = (existingDays ?? [])
      .map((row) => row.driver_key as string)
      .filter((key) => !keepDrivers.has(key));
    if (staleDays.length > 0) {
      await adminClient.from("carbon_route_days").delete().eq("service_date", serviceDate).in("driver_key", staleDays);
      await adminClient.from("carbon_order_telemetry").delete().eq("service_date", serviceDate).in("driver_key", staleDays);
    }
    const dayWrite = await adminClient.from("carbon_route_days").upsert(routes.map((route) => ({
      driver_key: route.driverId ?? "",
      driver_id: route.driverId,
      service_date: serviceDate,
      depot_placeholder: placeholder,
      depot_lat: depotPoint.lat,
      depot_lng: depotPoint.lng,
      matrix_source: route.matrixSource,
      formula: route.formula,
      allocation: route.allocation,
      combined_m: route.combinedMeters,
      solo_m: route.soloMeters,
      saved_m: route.savedMeters,
      combined_miles: route.combinedMiles,
      solo_miles: route.soloMiles,
      miles_saved: route.milesSaved,
      co2_kg: route.co2Kg,
      order_count: route.orders.length,
      computed_at: new Date().toISOString(),
    })), { onConflict: "driver_key,service_date" });
    const keepOrders = new Set(routes.flatMap((route) => route.orders.map((order) => `${order.orderKey}|${route.driverId ?? ""}`)));
    const { data: existingOrders } = await adminClient
      .from("carbon_order_telemetry")
      .select("order_key,driver_key")
      .eq("service_date", serviceDate);
    const staleOrders = (existingOrders ?? []).filter((row) => !keepOrders.has(`${row.order_key}|${row.driver_key}`));
    for (const row of staleOrders) {
      await adminClient.from("carbon_order_telemetry").delete().eq("service_date", serviceDate).eq("order_key", row.order_key);
    }
    const orderRows = routes.flatMap((route) => route.orders.map((order) => ({
      order_key: order.orderKey,
      order_kind: order.kind,
      order_id: order.orderId,
      customer_id: owners.get(order.orderKey) ?? null,
      driver_key: route.driverId ?? "",
      driver_id: route.driverId,
      service_date: serviceDate,
      depot_placeholder: placeholder,
      matrix_source: route.matrixSource,
      formula: route.formula,
      allocation: route.allocation,
      stop_ids: order.stopIds,
      solo_m: order.soloMeters,
      attributed_m: order.attributedMeters,
      saved_m: order.savedMeters,
      solo_miles: order.soloMiles,
      attributed_miles: order.attributedMiles,
      miles_saved: order.milesSaved,
      co2_kg: order.co2Kg,
      computed_at: new Date().toISOString(),
    })));
    const orderWrite = orderRows.length > 0
      ? await adminClient.from("carbon_order_telemetry").upsert(orderRows, { onConflict: "order_key,service_date" })
      : { error: null };
    const refreshed = await adminClient.rpc("refresh_carbon_rollups");
    persisted = !dayWrite.error && !orderWrite.error && !refreshed.error;
  }

  const fields = customerFields(placeholder, enabled, routes);
  return json({
    contract: ROUTING_API_VERSION,
    serviceDate,
    source: "hosted",
    fixture: false,
    persisted,
    enabled,
    ...fields,
    combinedMiles: Number(routes.reduce((sum, route) => sum + route.combinedMiles, 0).toFixed(2)),
    soloMiles: Number(routes.reduce((sum, route) => sum + route.soloMiles, 0).toFixed(2)),
    milesSaved: Number(routes.reduce((sum, route) => sum + route.milesSaved, 0).toFixed(2)),
    co2Kg: Number(routes.reduce((sum, route) => sum + route.co2Kg, 0).toFixed(2)),
    routes: routes.map((route) => ({
      ...route,
      customerMetrics: fields.customer_metrics,
      customerMilesSaved: fields.customerMilesSaved === null ? null : route.customerMilesSaved,
      customerCo2Kg: fields.customerCo2Kg === null ? null : route.customerCo2Kg,
    })),
    fixtureReport: fixture,
  });
});
