import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { loadCoRouteSettings, prepareHostedCoRoute } from "../_shared/coRouteHosted.ts";
import { loadHostedHubs } from "../_shared/hubsHosted.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import {
  DEFAULT_INTAKE_BAGS,
  assignStopsToHubs,
  dispatchWithHubs,
  modelHubThroughput,
  pickupsFromStops,
  ROUTING_API_VERSION,
  type CoRouteHeld,
  type DispatchDriver,
  type RoutingStop,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "dispatch-driver-day");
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
    service_date?: string;
    stops?: RoutingStop[];
    drivers?: DispatchDriver[];
    intake_bags?: number;
    persist?: boolean;
  };
  if (!body.service_date) return json({ error: "service_date required" }, 400);
  const serviceDate = body.service_date;

  const hostedHubs = await loadHostedHubs(adminClient);

  const { data: setting } = await adminClient.from("app_settings").select("value").eq("key", "routing_dispatch").maybeSingle();
  const intake = body.intake_bags
    ?? (typeof setting?.value?.intake_bags === "number" ? setting.value.intake_bags as number : DEFAULT_INTAKE_BAGS);

  let stops = body.stops ?? [];
  if (stops.length === 0) {
    const { data: rows } = await adminClient
      .from("stops")
      .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,store_id,expected_bag_count,parcel_count,assigned_driver_id")
      .eq("service_date", body.service_date)
      .in("status", ["pending", "enroute"]);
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
        storeId: row.store_id ?? undefined,
        status: row.status,
        seq: row.seq,
      }];
    });
    const drivers = (body.drivers ?? []).map((driver) => {
      if (driver.currentStopId) return driver;
      const current = (rows ?? []).find((row) =>
        row.assigned_driver_id === driver.driverId && (row.status === "enroute" || row.status === "active" || row.status === "in_progress")
      );
      return current ? { ...driver, currentStopId: current.id as string } : driver;
    });
    body.drivers = drivers;
  }

  const coRoute = await loadCoRouteSettings(adminClient);
  let corouteHeld: CoRouteHeld[] = [];
  if (coRoute.enabled) {
    const prepared = await prepareHostedCoRoute(adminClient, stops, body.service_date, coRoute);
    stops = prepared.stops;
    corouteHeld = prepared.held;
  }

  const stopsByHub = assignStopsToHubs(stops, hostedHubs.catalog.hubs);
  const throughputPlans = hostedHubs.throughput.enabled
    ? modelHubThroughput({
      hubs: hostedHubs.catalog.hubs,
      serviceDate,
      pickupsByHub: Object.fromEntries(hostedHubs.catalog.hubs.map((hub) => [
        hub.id,
        pickupsFromStops(stopsByHub.get(hub.id) ?? [], serviceDate),
      ])),
      settings: hostedHubs.throughput,
    })
    : [];
  const intakeBagsByHub = hostedHubs.throughput.enabled
    ? Object.fromEntries(throughputPlans.map((plan) => [plan.hubId, Math.min(intake, plan.pacedIntakeBags)]))
    : undefined;
  const returnReadyByOrder = hostedHubs.throughput.enabled
    ? Object.assign({}, ...throughputPlans.map((plan) => plan.returnReadyByOrder))
    : undefined;

  const result = dispatchWithHubs({
    serviceDate,
    stops,
    drivers: body.drivers ?? [],
    hubs: hostedHubs.catalog.hubs,
    multiHub: hostedHubs.multiHubEnabled,
    intakeBags: intake,
    intakeBagsByHub,
    returnReadyByOrder,
  });

  let persisted = false;
  if (body.persist !== false) {
    const { error } = await adminClient.from("routing_dispatch_days").upsert({
      service_date: body.service_date,
      intake_bags: result.intakeBags,
      intake_used: result.intakeUsed,
      driver_count: result.assignments.length,
      assigned_stops: result.assignments.reduce((sum, row) => sum + row.stops, 0),
      held_stops: result.held.length,
      stop_spread: result.stopSpread,
      minute_spread: result.minuteSpread,
      feasible: result.feasible,
      result,
      computed_at: new Date().toISOString(),
    });
    persisted = !error;
  }

  return json({
    contract: ROUTING_API_VERSION,
    ...result,
    persisted,
    assignments_written: false,
    offers_created: false,
    customer_metrics: hostedHubs.customerMetrics,
    coroute_enabled: coRoute.enabled,
    coroute_held: corouteHeld,
    multi_hub_enabled: hostedHubs.multiHubEnabled,
    throughput_enabled: hostedHubs.throughput.enabled,
    hubs: result.hubs,
  });
});
