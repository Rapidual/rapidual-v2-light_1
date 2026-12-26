import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import {
  attachStoredPickupWindows,
  capacityMode,
  DEFAULT_INTAKE_BAGS,
  pickupWindowsFromSettings,
  ROUTING_API_VERSION,
  simulateCapacity,
  simulateOcPilotVolume,
  STORED_PICKUP_WINDOWS,
  WASHHQ_PLACEHOLDER,
  type CapacityVolumeInput,
  type RoutingStop,
  type Vehicle,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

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
    retailerId: ((row.retailer_id ?? row.store_id) as string | null) ?? undefined,
    status: (row.status as string | null) ?? undefined,
    seq: (row.seq as number | null) ?? undefined,
    zip: (row.zip as string | null) ?? undefined,
  };
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "simulate-capacity");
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
    volume?: CapacityVolumeInput[];
    vehicle?: Vehicle;
    intake_bags?: number;
    min_on_time_pct?: number;
    max_drivers?: number;
  };
  const mode = capacityMode(body);
  if (mode.mode === "error") return json({ error: mode.error }, 400);

  const fixtureReport = simulateOcPilotVolume();
  const envelope = {
    contract: ROUTING_API_VERSION,
    persisted: false as const,
    assignments_written: false as const,
    offers_created: false as const,
  };

  if (mode.mode === "fixture") {
    return json({
      ...envelope,
      ...fixtureReport,
      customer_metrics: "coming_soon",
    });
  }

  const { data: depot } = await adminClient.from("depots").select("lat,lng,is_placeholder").eq("id", "washhq").maybeSingle();
  const depotPoint = depot?.lat != null && depot?.lng != null
    ? { lat: depot.lat as number, lng: depot.lng as number }
    : WASHHQ_PLACEHOLDER;
  const customerMetrics = depot?.is_placeholder === false ? "ready" : "coming_soon";

  const { data: setting } = await adminClient.from("app_settings").select("value").eq("key", "routing_dispatch").maybeSingle();
  const intake = body.intake_bags
    ?? (typeof setting?.value?.intake_bags === "number" ? setting.value.intake_bags as number : DEFAULT_INTAKE_BAGS);

  const { data: windowSetting } = await adminClient.from("app_settings").select("value").eq("key", "pickup_windows").maybeSingle();
  const windows = pickupWindowsFromSettings(windowSetting?.value);
  const pickupWindows = windows.length > 0 ? windows : STORED_PICKUP_WINDOWS;

  if (mode.mode === "supplied") {
    const report = simulateCapacity({
      serviceDate: mode.serviceDate,
      volume: body.volume,
      depot: depotPoint,
      vehicle: body.vehicle,
      intakeBags: intake,
      windows: pickupWindows,
      minOnTimePct: body.min_on_time_pct,
      maxDrivers: body.max_drivers,
      source: "supplied",
    });
    if (report.gap && report.stops === 0 && report.orders === 0) {
      return json({ error: report.gap }, 400);
    }
    return json({
      ...envelope,
      ...report,
      customer_metrics: customerMetrics,
      fixtureReport,
    });
  }

  const { data: rows } = await adminClient
    .from("stops")
    .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,retailer_id,store_id,expected_bag_count,parcel_count,zip")
    .eq("service_date", mode.serviceDate)
    .order("seq");
  const loaded = (rows ?? []).flatMap((row) => {
    const stop = stopFromRow(row as Record<string, unknown>);
    return stop ? [stop] : [];
  });
  const pickupOrderIds = [...new Set(loaded.flatMap((stop) => stop.kind === "laundry_pickup" && stop.orderId ? [stop.orderId] : []))];
  const scheduledForByOrder = new Map<string, string>();
  const onDemandOrderIds = new Set<string>();
  if (pickupOrderIds.length > 0) {
    const [ordersRes, jobsRes] = await Promise.all([
      adminClient.from("orders").select("id,scheduled_for").in("id", pickupOrderIds),
      adminClient.from("jobs").select("order_id,mode").in("order_id", pickupOrderIds).eq("mode", "on_demand"),
    ]);
    if (!ordersRes.error && !jobsRes.error) {
      for (const order of ordersRes.data ?? []) {
        if (typeof order.id === "string" && typeof order.scheduled_for === "string") {
          scheduledForByOrder.set(order.id, order.scheduled_for);
        }
      }
      for (const job of jobsRes.data ?? []) {
        if (typeof job.order_id === "string") onDemandOrderIds.add(job.order_id);
      }
    }
  }
  const hostedStops = attachStoredPickupWindows(loaded, {
    scheduledForByOrder,
    onDemandOrderIds,
    windows: pickupWindows,
  });
  const report = simulateCapacity({
    serviceDate: mode.serviceDate,
    stops: hostedStops,
    depot: depotPoint,
    vehicle: body.vehicle,
    intakeBags: intake,
    windows: pickupWindows,
    minOnTimePct: body.min_on_time_pct,
    maxDrivers: body.max_drivers,
    source: "hosted",
  });
  return json({
    ...envelope,
    ...report,
    customer_metrics: customerMetrics,
    fixtureReport,
  });
});
