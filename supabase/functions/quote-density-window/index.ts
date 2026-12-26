import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import {
  DENSITY_DEFAULT_WINDOW_MIN,
  DEFAULT_BAGS,
  DEFAULT_PARCELS,
  DEFAULT_SHIFT_START_MIN,
  densityDemandFromStops,
  ocDensityBenchmark,
  optimizeRoute,
  quoteDensityWindow,
  ROUTING_API_VERSION,
  ROUTING_DENSITY_ENV,
  ROUTING_DENSITY_SETTING,
  routingDensityEnabled,
  SCHEDULED_SHIFT_END_MIN,
  WASHHQ_PLACEHOLDER,
  type DensityDemand,
  type DensityDriver,
  type LiveRoute,
  type RoutingStop,
  type Vehicle,
} from "../../../packages/routing/src/index.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const LOCATION_MAX_AGE_MS = 15 * 60 * 1000;

function asDate(value: string | undefined): string | null {
  if (!value) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function pacificClock(at = new Date()): { date: string; minutes: number } {
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)) {
    parts[part.type] = part.value;
  }
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: hour * 60 + minute,
  };
}

function stopFromRow(row: Record<string, unknown>): (RoutingStop & { driverId: string | null }) | null {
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

function isOpen(stop: RoutingStop): boolean {
  const status = stop.status ?? "";
  return status !== "completed" && status !== "done" && status !== "cancelled" && status !== "exception";
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "quote-density-window");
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

  const body = await req.json().catch(() => ({})) as {
    fixture?: string;
    benchmark?: boolean;
    service_date?: string;
    now_min?: number;
    zip?: string;
    lat?: number;
    lng?: number;
    kind?: "laundry" | "retail";
    bags?: number;
    revenue_cents?: number | null;
    requested_start_min?: number | null;
    requested_end_min?: number | null;
    window_minutes?: number;
    drivers?: DensityDriver[];
    routes?: LiveRoute[];
    demand?: DensityDemand[];
    stops?: RoutingStop[];
    vehicle?: Vehicle;
  };

  if (body.fixture && body.fixture !== "oc-density-day") return json({ error: "unknown fixture" }, 400);
  if (body.service_date && !asDate(body.service_date)) return json({ error: "service_date must be YYYY-MM-DD" }, 400);

  const { data: flagRow } = await adminClient.from("app_settings").select("value").eq("key", ROUTING_DENSITY_SETTING).maybeSingle();
  const enabled = routingDensityEnabled(flagRow?.value, Deno.env.get(ROUTING_DENSITY_ENV));
  const fixtureRequest = body.fixture === "oc-density-day" || body.benchmark === true;
  const clock = pacificClock();

  if (fixtureRequest) {
    const benchmark = ocDensityBenchmark();
    return json({
      contract: ROUTING_API_VERSION,
      enabled,
      reason: enabled ? "routing_density is on" : "routing_density is off",
      persisted: false,
      offers_created: false,
      fixture: true,
      customer_metrics: "coming_soon",
      zip: null,
      windowMinutes: benchmark.windowMinutes,
      snapshot: null,
      windows: [],
      recommendation: null,
      benchmark,
    });
  }

  if (!enabled) {
    return json({
      contract: ROUTING_API_VERSION,
      enabled: false,
      reason: "routing_density is off",
      persisted: false,
      offers_created: false,
      fixture: false,
      customer_metrics: "coming_soon",
      zip: body.zip ?? null,
      windowMinutes: body.window_minutes ?? DENSITY_DEFAULT_WINDOW_MIN,
      snapshot: null,
      windows: [],
      recommendation: null,
    });
  }

  const zip = typeof body.zip === "string" ? body.zip : "";
  if (!/^\d{5}$/.test(zip)) return json({ error: "zip required" }, 400);
  const serviceDate = body.service_date ?? clock.date;
  const nowMin = typeof body.now_min === "number" && Number.isFinite(body.now_min) ? body.now_min : clock.minutes;

  const { data: depot } = await adminClient.from("depots").select("lat,lng").eq("id", "washhq").maybeSingle();
  const depotPoint = depot?.lat != null && depot?.lng != null
    ? { lat: depot.lat as number, lng: depot.lng as number }
    : WASHHQ_PLACEHOLDER;
  const vehicle: Vehicle = body.vehicle ?? {
    bags: DEFAULT_BAGS,
    parcels: DEFAULT_PARCELS,
    shiftStartMin: DEFAULT_SHIFT_START_MIN,
    shiftEndMin: SCHEDULED_SHIFT_END_MIN,
  };

  let drivers = body.drivers ?? [];
  let routes = body.routes ?? [];
  let demand = body.demand ?? [];

  if (drivers.length === 0 || demand.length === 0 || routes.length === 0) {
    let stops = (body.stops ?? []).map((stop) => ({ ...stop, driverId: null as string | null }));
    if (stops.length === 0) {
      const { data: rows } = await adminClient
        .from("stops")
        .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,retailer_id,store_id,expected_bag_count,parcel_count,zip,assigned_driver_id")
        .eq("service_date", serviceDate)
        .order("seq");
      stops = (rows ?? []).flatMap((row) => {
        const stop = stopFromRow(row as Record<string, unknown>);
        return stop ? [stop] : [];
      });
    }

    if (demand.length === 0) demand = densityDemandFromStops(stops.filter(isOpen));

    const openByDriver = new Map<string, RoutingStop[]>();
    for (const stop of stops) {
      if (!stop.driverId || !isOpen(stop)) continue;
      const list = openByDriver.get(stop.driverId) ?? [];
      list.push(stop);
      openByDriver.set(stop.driverId, list);
    }

    if (routes.length === 0) {
      routes = [...openByDriver.entries()].map(([driverId, driverStops]) => ({
        driverId,
        plan: optimizeRoute({
          depot: depotPoint,
          stops: driverStops,
          vehicle,
          serviceDate,
        }),
        stops: driverStops,
        vehicle,
        depot: depotPoint,
        serviceDate,
      }));
    }

    if (drivers.length === 0) {
      const since = new Date(Date.now() - LOCATION_MAX_AGE_MS).toISOString();
      const { data: locations } = await adminClient
        .from("driver_locations")
        .select("driver_id,lat,lng,seen_at")
        .gt("seen_at", since);
      const located = new Map((locations ?? []).map((row) => [row.driver_id as string, row]));
      const ids = new Set<string>([
        ...openByDriver.keys(),
        ...[...located.keys()],
      ]);
      drivers = [...ids].sort().flatMap((driverId) => {
        const loc = located.get(driverId);
        const remaining = openByDriver.get(driverId) ?? [];
        const route = routes.find((row) => row.driverId === driverId);
        const lat = typeof loc?.lat === "number" ? loc.lat : remaining[0]?.lat ?? depotPoint.lat;
        const lng = typeof loc?.lng === "number" ? loc.lng : remaining[0]?.lng ?? depotPoint.lng;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
        return [{
          driverId,
          lat,
          lng,
          zip: remaining[0]?.zip,
          remainingStops: remaining,
          plan: route?.plan ?? null,
          online: true,
        }];
      });
    }
  }

  const quote = quoteDensityWindow({
    enabled: true,
    serviceDate,
    nowMin,
    zip,
    lat: body.lat,
    lng: body.lng,
    kind: body.kind,
    bags: body.bags,
    revenueCents: typeof body.revenue_cents === "number" ? body.revenue_cents : null,
    requestedStartMin: body.requested_start_min,
    requestedEndMin: body.requested_end_min,
    windowMinutes: body.window_minutes,
    drivers,
    routes,
    demand,
    depot: depotPoint,
    vehicle,
  });

  return json({
    contract: ROUTING_API_VERSION,
    enabled: quote.enabled,
    reason: quote.reason,
    persisted: false,
    offers_created: false,
    fixture: false,
    customer_metrics: "coming_soon",
    zip: quote.zip,
    windowMinutes: quote.windowMinutes,
    snapshot: quote.snapshot,
    windows: quote.windows,
    recommendation: quote.recommendation,
  });
});
