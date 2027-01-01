import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { loadHostedHubs } from "../_shared/hubsHosted.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import {
  assignStopsToHubs,
  modelHubThroughput,
  pickupsFromStops,
  ROUTING_API_VERSION,
  throughputBenchmark,
  type IntakePickup,
  type RoutingStop,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function asDate(value: string | undefined): string | null {
  if (!value) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "model-washhq-throughput");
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
    pickups?: IntakePickup[];
    stops?: RoutingStop[];
    queue_bags?: number;
    queue_bags_by_hub?: Record<string, number>;
    mode?: "scheduled" | "on_demand";
  };

  const hostedHubs = await loadHostedHubs(adminClient);
  const fixtureBenchmark = body.fixture === "oc-pilot-day" || body.benchmark === true;
  if (fixtureBenchmark) {
    return json({
      contract: ROUTING_API_VERSION,
      enabled: hostedHubs.throughput.enabled,
      multi_hub_enabled: hostedHubs.multiHubEnabled,
      fixture: true,
      persisted: false,
      offers_created: false,
      customer_metrics: "coming_soon",
      benchmark: throughputBenchmark(),
      hubs: hostedHubs.catalog.hubs.map((hub) => ({ id: hub.id, placeholder: hub.placeholder })),
    });
  }

  if (!hostedHubs.throughput.enabled) {
    return json({
      contract: ROUTING_API_VERSION,
      enabled: false,
      multi_hub_enabled: hostedHubs.multiHubEnabled,
      reason: "routing_washhq_throughput is off",
      persisted: false,
      offers_created: false,
      customer_metrics: hostedHubs.customerMetrics,
    });
  }

  const serviceDate = asDate(body.service_date);
  if (!serviceDate) return json({ error: "service_date must be YYYY-MM-DD" }, 400);

  let pickups = body.pickups ?? [];
  if (pickups.length === 0 && body.stops && body.stops.length > 0) {
    pickups = pickupsFromStops(body.stops, serviceDate);
  }
  if (pickups.length === 0) {
    const { data: rows } = await adminClient
      .from("stops")
      .select("id,order_id,service_date,expected_bag_count,lat,lng")
      .eq("kind", "laundry_pickup")
      .eq("service_date", serviceDate);
    const loaded: RoutingStop[] = (rows ?? []).flatMap((row) => {
      if (typeof row.id !== "string" || row.lat == null || row.lng == null) return [];
      const bags = typeof row.expected_bag_count === "number" && row.expected_bag_count > 0 ? row.expected_bag_count : 1;
      return [{
        id: row.id,
        kind: "laundry_pickup" as const,
        lat: row.lat as number,
        lng: row.lng as number,
        units: bags,
        orderId: typeof row.order_id === "string" ? row.order_id : undefined,
      }];
    });
    body.stops = loaded;
    pickups = pickupsFromStops(loaded, serviceDate);
  }

  const pickupStops = (body.stops ?? []).filter((stop) => stop.kind === "laundry_pickup");
  const stopsByHub = assignStopsToHubs(pickupStops, hostedHubs.catalog.hubs);
  const pickupsByHub = Object.fromEntries(hostedHubs.catalog.hubs.map((hub) => {
    const hubStops = stopsByHub.get(hub.id) ?? [];
    if (hubStops.length > 0) return [hub.id, pickupsFromStops(hubStops, serviceDate)];
    if (pickupStops.length === 0 && hub.id === hostedHubs.primary.id) return [hub.id, pickups];
    return [hub.id, [] as IntakePickup[]];
  }));

  const queueByHub = body.queue_bags_by_hub ?? (
    typeof body.queue_bags === "number" ? { [hostedHubs.primary.id]: body.queue_bags } : undefined
  );
  const plans = modelHubThroughput({
    hubs: hostedHubs.catalog.hubs,
    serviceDate,
    pickupsByHub,
    queueByHub,
    settings: hostedHubs.throughput,
    mode: body.mode,
  });

  return json({
    contract: ROUTING_API_VERSION,
    enabled: true,
    multi_hub_enabled: hostedHubs.multiHubEnabled,
    serviceDate,
    hubs: hostedHubs.catalog.hubs.map((hub) => ({ id: hub.id, placeholder: hub.placeholder })),
    plans,
    persisted: false,
    offers_created: false,
    customer_metrics: hostedHubs.customerMetrics,
  });
});
