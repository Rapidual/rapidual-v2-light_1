import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { hostedHubForStops, loadHostedHubs } from "../_shared/hubsHosted.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { createMatrixGate } from "../_shared/routingMatrix.ts";
import {
  attachStoredPickupWindows,
  dailyReplayReport,
  MIN_ETA_SAMPLES,
  pickupWindowsFromSettings,
  planNewportDec31,
  replayDay,
  replayMode,
  hubPoint,
  replayOcPilot,
  ROUTING_API_VERSION,
  type DailyReplayReport,
  type EtaModel,
  type HostedReplayStop,
  type ReplayReport,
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
    status: (row.status as string | null) ?? undefined,
    seq: (row.seq as number | null) ?? undefined,
    zip: (row.zip as string | null) ?? undefined,
    driverId: (row.assigned_driver_id as string | null) ?? null,
  };
}

function emptyHosted(serviceDate: string): ReplayReport {
  const zero = {
    distanceMeters: 0,
    miles: 0,
    stops: 0,
    hours: 0,
    stopsPerHour: 0,
    onTimePct: null,
    onTimeStops: 0,
    lateStops: 0,
    untimedStops: 0,
  };
  return {
    serviceDate,
    optimized: zero,
    naive: zero,
    milesSaved: 0,
    source: "hosted",
    fixture: false,
  };
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "replay-route-day");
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
    stops?: RoutingStop[];
    vehicle?: Vehicle;
  };
  const mode = replayMode(body);
  if (mode.mode === "error") return json({ error: mode.error }, 400);

  if (mode.mode === "fixture") {
    if (mode.fixture === "newport-dec-31") {
      const newport = planNewportDec31();
      return json({
        contract: ROUTING_API_VERSION,
        ...newport.replay,
        persisted: false,
        newport,
      });
    }
    return json({
      contract: ROUTING_API_VERSION,
      ...replayOcPilot(),
      persisted: false,
    });
  }

  const hostedHubs = await loadHostedHubs(adminClient);
  const vehicle = body.vehicle;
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
    const depotPoint = hubPoint(hostedHubForStops(hostedHubs, stops));
    const points = [{ id: "__depot__", ...depotPoint }, ...stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng }))];
    return gate.matrixFor(points, token);
  }

  if (mode.mode === "supplied") {
    const stops = body.stops ?? [];
    const depotPoint = hubPoint(hostedHubForStops(hostedHubs, stops));
    const report = replayDay({
      serviceDate: mode.serviceDate,
      stops,
      depot: depotPoint,
      vehicle,
      matrix: await matrixFor(stops),
      etaModel,
      source: "supplied",
    });
    const fixtureReport = replayOcPilot();
    return json({
      contract: ROUTING_API_VERSION,
      ...report,
      persisted: false,
      fixtureReport,
    });
  }

  const { data: rows } = await adminClient
    .from("stops")
    .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,retailer_id,store_id,expected_bag_count,parcel_count,assigned_driver_id,zip")
    .eq("service_date", mode.serviceDate)
    .order("seq");
  const loaded = (rows ?? []).flatMap((row) => {
    const stop = stopFromRow(row as Record<string, unknown>);
    return stop ? [stop] : [];
  });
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
    // A failed read leaves those pickups untimed. Do not guess a window.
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
  const hostedStops = attachStoredPickupWindows(loaded, { scheduledForByOrder, onDemandOrderIds, windows });

  const matrices: Record<string, TravelMatrix> = {};
  const byDriver = new Map<string, RoutingStop[]>();
  for (const stop of hostedStops) {
    const key = stop.driverId ?? "";
    const list = byDriver.get(key) ?? [];
    list.push(stop);
    byDriver.set(key, list);
  }
  for (const [key, stops] of byDriver) {
    matrices[key] = await matrixFor(stops);
  }

  const daily: DailyReplayReport = dailyReplayReport({
    serviceDate: mode.serviceDate,
    hostedStops,
    depot: hubPoint(hostedHubForStops(hostedHubs, hostedStops)),
    vehicle,
    etaModel,
    matrices,
  });
  const top = daily.hosted ?? emptyHosted(mode.serviceDate);
  return json({
    contract: ROUTING_API_VERSION,
    ...top,
    persisted: false,
    daily,
  });
});
