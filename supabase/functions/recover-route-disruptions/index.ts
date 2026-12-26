import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import {
  DEFAULT_BAGS,
  DEFAULT_PARCELS,
  DEFAULT_SHIFT_START_MIN,
  recoverDisruptions,
  ROUTING_API_VERSION,
  routingRecoveryEnabled,
  SCHEDULED_SHIFT_END_MIN,
  WASHHQ_PLACEHOLDER,
  type Disruption,
  type RecoveryDriver,
  type RecoveryStop,
  type RoutePlan,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

const DEFAULT_VEHICLE = {
  bags: DEFAULT_BAGS,
  parcels: DEFAULT_PARCELS,
  shiftStartMin: DEFAULT_SHIFT_START_MIN,
  shiftEndMin: SCHEDULED_SHIFT_END_MIN,
};

function stopFromRow(row: Record<string, unknown>): RecoveryStop | null {
  if (row.lat == null || row.lng == null) return null;
  return {
    id: row.id as string,
    kind: row.kind as RecoveryStop["kind"],
    lat: row.lat as number,
    lng: row.lng as number,
    units: (row.expected_bag_count ?? row.parcel_count ?? 1) as number,
    orderId: (row.order_id as string | null) ?? undefined,
    retailOrderId: (row.retail_order_id as string | null) ?? undefined,
    shopOrderId: (row.shop_order_id as string | null) ?? undefined,
    status: (row.status as string | null) ?? undefined,
    seq: (row.seq as number | null) ?? undefined,
    zip: (row.zip as string | null) ?? undefined,
    completedAt: (row.completed_at as string | null) ?? undefined,
    assignedDriverId: (row.assigned_driver_id as string | null) ?? null,
  };
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "recover-route-disruptions");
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

  const { data: setting } = await adminClient.from("app_settings").select("value").eq("key", "routing_recovery").maybeSingle();
  const enabled = routingRecoveryEnabled(setting?.value);
  if (!enabled) {
    return json({
      contract: ROUTING_API_VERSION,
      enabled: false,
      recovered: false,
      reason: "routing_recovery is off",
      assignments: [],
      held: [],
      cancelledStopIds: [],
      rescheduledStopIds: [],
      movedStopIds: [],
      completedStopsUnchanged: true,
      onTimePct: null,
      lateStops: 0,
      offers_created: false,
      assignments_written: false,
      persisted: false,
      feasible: false,
      customer_metrics: "coming_soon",
    });
  }

  const body = await req.json() as {
    service_date?: string;
    now_min?: number;
    stops?: RecoveryStop[];
    drivers?: RecoveryDriver[];
    disruptions?: Disruption[];
    intake_bags?: number;
    plans?: Record<string, RoutePlan>;
  };
  if (!body.service_date) return json({ error: "service_date required" }, 400);
  if (typeof body.now_min !== "number") return json({ error: "now_min required" }, 400);

  const { data: depot } = await adminClient.from("depots").select("lat,lng,is_placeholder").eq("id", "washhq").maybeSingle();
  const depotPoint = depot?.lat != null && depot?.lng != null
    ? { lat: depot.lat as number, lng: depot.lng as number }
    : WASHHQ_PLACEHOLDER;

  let stops = body.stops ?? [];
  let drivers = body.drivers ?? [];
  if (stops.length === 0) {
    const { data: rows } = await adminClient
      .from("stops")
      .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,expected_bag_count,parcel_count,assigned_driver_id,completed_at,zip")
      .eq("service_date", body.service_date);
    stops = (rows ?? []).flatMap((row) => {
      const stop = stopFromRow(row as Record<string, unknown>);
      return stop ? [stop] : [];
    });
  }
  if (drivers.length === 0) {
    const ids = [...new Set(stops.map((stop) => stop.assignedDriverId).filter((id): id is string => !!id))].sort();
    drivers = ids.map((driverId) => {
      const current = stops.find((stop) =>
        stop.assignedDriverId === driverId && (stop.status === "enroute" || stop.status === "active" || stop.status === "in_progress")
      );
      return {
        driverId,
        vehicle: DEFAULT_VEHICLE,
        currentStopId: current?.id ?? null,
      };
    });
  }

  const result = recoverDisruptions({
    enabled: true,
    serviceDate: body.service_date,
    depot: depotPoint,
    nowMin: body.now_min,
    stops,
    drivers,
    disruptions: body.disruptions ?? [],
    intakeBags: body.intake_bags,
    plans: body.plans,
  });

  return json({
    contract: ROUTING_API_VERSION,
    ...result,
    persisted: false,
    customer_metrics: depot?.is_placeholder === false ? "ready" : "coming_soon",
  });
});
