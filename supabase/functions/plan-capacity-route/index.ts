import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { loadCapacityRouteSettings } from "../_shared/capacityHosted.ts";
import { loadCoRouteSettings, prepareHostedCoRoute } from "../_shared/coRouteHosted.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { createMatrixGate } from "../_shared/routingMatrix.ts";
import {
  capacityRouteBenchmark,
  DEFAULT_BAGS,
  DEFAULT_PARCELS,
  DEFAULT_SHIFT_START_MIN,
  planCapacityRoute,
  ROUTING_API_VERSION,
  SCHEDULED_SHIFT_END_MIN,
  WASHHQ_PLACEHOLDER,
  type HeadHomeDriver,
  type IdleDriver,
  type RoutingStop,
  type StoreSchedule,
  type Vehicle,
  type ZipDemand,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "plan-capacity-route");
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
    benchmark?: boolean;
    service_date?: string;
    driver_id?: string;
    stops?: RoutingStop[];
    stores?: StoreSchedule[];
    vehicle?: Vehicle;
    now_min?: number;
    drivers?: HeadHomeDriver[];
    idle_drivers?: IdleDriver[];
    demand?: ZipDemand[];
  };

  const settings = await loadCapacityRouteSettings(adminClient);
  const fixtureBenchmark = body.fixture === "capacity-day" || body.benchmark === true;

  if (fixtureBenchmark) {
    const { plan: _plan, ...report } = capacityRouteBenchmark();
    return json({
      contract: ROUTING_API_VERSION,
      enabled: settings.enabled,
      fixture: true,
      persisted: false,
      offers_created: false,
      customer_metrics: "coming_soon",
      benchmark: report,
    });
  }

  if (!settings.enabled) {
    return json({
      contract: ROUTING_API_VERSION,
      enabled: false,
      reason: "routing_capacity is off",
      plan: null,
      held: [],
      splits: [],
      headHome: null,
      idle: null,
      persisted: false,
      offers_created: false,
    });
  }

  if (!body.service_date) return json({ error: "service_date required" }, 400);

  const { data: depot } = await adminClient.from("depots").select("lat,lng,is_placeholder").eq("id", "washhq").maybeSingle();
  const depotPoint = depot?.lat != null && depot?.lng != null
    ? { lat: depot.lat as number, lng: depot.lng as number }
    : WASHHQ_PLACEHOLDER;

  let stops = body.stops ?? [];
  if (stops.length === 0) {
    let query = adminClient
      .from("stops")
      .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,retailer_id,store_id,expected_bag_count,parcel_count,completed_at,zip")
      .eq("service_date", body.service_date)
      .order("seq");
    if (body.driver_id) query = query.eq("assigned_driver_id", body.driver_id);
    const { data: rows } = await query;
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
        zip: row.zip ?? undefined,
        completedAt: (row.completed_at as string | null) ?? null,
      }];
    });
  }

  const coRoute = await loadCoRouteSettings(adminClient);
  const prepared = body.stores
    ? { stops, held: [] }
    : await prepareHostedCoRoute(adminClient, stops, body.service_date, coRoute);
  const vehicle: Vehicle = body.vehicle ?? {
    bags: DEFAULT_BAGS,
    parcels: DEFAULT_PARCELS,
    shiftStartMin: DEFAULT_SHIFT_START_MIN,
    shiftEndMin: SCHEDULED_SHIFT_END_MIN,
  };
  const points = [{ id: "__depot__", ...depotPoint }, ...prepared.stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng }))];
  const matrix = await createMatrixGate(adminClient).matrixFor(points, blankToNull(Deno.env.get("MAPBOX_SERVER_TOKEN")));
  const planned = planCapacityRoute({
    enabled: true,
    depot: depotPoint,
    stops: prepared.stops,
    vehicle,
    serviceDate: body.service_date,
    stores: body.stores,
    settings,
    matrix,
    nowMin: body.now_min,
    drivers: body.drivers,
    idleDrivers: body.idle_drivers,
    demand: body.demand,
  });

  return json({
    contract: ROUTING_API_VERSION,
    enabled: true,
    reason: planned.reason,
    plan: planned.plan,
    held: [...prepared.held, ...planned.held],
    splits: planned.splits,
    headHome: planned.headHome,
    idle: planned.idle,
    persisted: false,
    offers_created: false,
    customer_metrics: depot?.is_placeholder === false ? "ready" : "coming_soon",
  });
});
