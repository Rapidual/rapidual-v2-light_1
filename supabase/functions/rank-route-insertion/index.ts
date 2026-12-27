import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { hostedHubForStops, loadHostedHubs } from "../_shared/hubsHosted.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { createMatrixGate } from "../_shared/routingMatrix.ts";
import {
  DEFAULT_BAGS,
  DEFAULT_PARCELS,
  DEFAULT_SHIFT_START_MIN,
  INSERTION_MAX_ADDED_MINUTES,
  MIN_ETA_SAMPLES,
  optimizeRoute,
  rankInsertion,
  ROUTING_API_VERSION,
  hubPoint,
  SCHEDULED_SHIFT_END_MIN,
  type EtaModel,
  type InsertionCandidate,
  type LiveRoute,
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
  const limited = await rateLimit(req, "rank-route-insertion");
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

  const { data: enabled, error } = await adminClient.rpc("routing_insertion_enabled");
  if (error || enabled !== true) {
    return json({
      contract: ROUTING_API_VERSION,
      enabled: false,
      offers: [],
      reason: "routing_insertion is off",
      offers_created: false,
    });
  }

  const body = await req.json() as {
    candidate?: InsertionCandidate;
    routes?: LiveRoute[];
    service_date?: string;
  };
  const candidate = body.candidate ?? { kind: "laundry_on_demand" as const, stops: [] };

  const { data: setting } = await adminClient.from("app_settings").select("value").eq("key", "routing_insertion").maybeSingle();
  const maxAdded = typeof setting?.value?.max_added_minutes === "number"
    ? setting.value.max_added_minutes as number
    : INSERTION_MAX_ADDED_MINUTES;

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

  let routes = body.routes ?? [];
  const hostedHubs = await loadHostedHubs(adminClient);
  const vehicle: Vehicle = {
    bags: DEFAULT_BAGS,
    parcels: DEFAULT_PARCELS,
    shiftStartMin: DEFAULT_SHIFT_START_MIN,
    shiftEndMin: SCHEDULED_SHIFT_END_MIN,
  };
  if (routes.length > 0) {
    routes = routes.map((route) => ({
      ...route,
      depot: hubPoint(hostedHubForStops(hostedHubs, route.stops)),
    }));
  }
  if (routes.length === 0 && body.service_date) {
    const { data: rows } = await adminClient
      .from("stops")
      .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,retailer_id,store_id,expected_bag_count,parcel_count,assigned_driver_id,zip")
      .eq("service_date", body.service_date)
      .not("assigned_driver_id", "is", null);
    const byDriver = new Map<string, RoutingStop[]>();
    for (const row of rows ?? []) {
      const stop = stopFromRow(row as Record<string, unknown>);
      const driverId = row.assigned_driver_id as string | null;
      if (!stop || !driverId) continue;
      const list = byDriver.get(driverId) ?? [];
      list.push(stop);
      byDriver.set(driverId, list);
    }
    routes = [...byDriver.entries()].map(([driverId, stops]) => {
      const depotPoint = hubPoint(hostedHubForStops(hostedHubs, stops));
      return {
        driverId,
        stops,
        vehicle,
        depot: depotPoint,
        serviceDate: body.service_date!,
        plan: optimizeRoute({ depot: depotPoint, stops, vehicle, serviceDate: body.service_date!, etaModel }),
      };
    });
  }

  const token = blankToNull(Deno.env.get("MAPBOX_SERVER_TOKEN"));
  const gate = createMatrixGate(adminClient);
  const matrices: Record<string, TravelMatrix> = {};
  for (const route of routes) {
    const points = [
      { id: "__depot__", ...route.depot },
      ...[...route.stops, ...candidate.stops].map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng })),
    ];
    matrices[route.driverId] = await gate.matrixFor(points, token);
  }

  const result = rankInsertion({
    enabled: true,
    candidate,
    routes,
    maxAddedMinutes: maxAdded,
    etaModel,
    matrices,
  });
  return json({
    contract: ROUTING_API_VERSION,
    ...result,
    offers_created: false,
  });
});
