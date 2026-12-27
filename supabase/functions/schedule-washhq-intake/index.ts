import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { hostedHubForStops, loadHostedHubs } from "../_shared/hubsHosted.ts";
import { returnOrderIds, withHostedPickupDates } from "../_shared/pickupDates.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { createMatrixGate } from "../_shared/routingMatrix.ts";
import {
  addDays,
  DEFAULT_INTAKE_BAGS,
  dueBackOrderFor,
  optimizeRoute,
  ROUTING_API_VERSION,
  hubPoint,
  modelWashThroughput,
  scheduleWashhqIntake,
  withDueBack,
  type IntakePickup,
  type RoutingStop,
  type Vehicle,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function asDate(value: string | undefined): string | null {
  if (!value) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "schedule-washhq-intake");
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
    from_date?: string;
    to_date?: string;
    service_date?: string;
    intake_bags?: number;
    pickups?: IntakePickup[];
    returns?: RoutingStop[];
    driver_id?: string;
    stops?: RoutingStop[];
    vehicle?: Vehicle;
    persist?: boolean;
  };

  const serviceDate = asDate(body.service_date);
  if (body.service_date && !serviceDate) return json({ error: "service_date must be YYYY-MM-DD" }, 400);

  const hostedHubs = await loadHostedHubs(adminClient);

  const { data: dispatchSetting } = await adminClient.from("app_settings").select("value").eq("key", "routing_dispatch").maybeSingle();
  const intakeBags = body.intake_bags
    ?? (typeof dispatchSetting?.value?.intake_bags === "number" ? dispatchSetting.value.intake_bags as number : DEFAULT_INTAKE_BAGS);

  let pickups = body.pickups ?? [];
  if (pickups.length === 0) {
    const toDate = asDate(body.to_date) ?? serviceDate ?? asDate(body.from_date);
    const fromDate = asDate(body.from_date) ?? (toDate ? addDays(toDate, -14) : null);
    if (!fromDate || !toDate) return json({ error: "from_date and to_date, or service_date, or pickups required" }, 400);
    const { data: rows } = await adminClient
      .from("stops")
      .select("id,order_id,service_date,expected_bag_count")
      .eq("kind", "laundry_pickup")
      .gte("service_date", fromDate)
      .lte("service_date", toDate);
    pickups = (rows ?? []).flatMap((row) => {
      if (typeof row.id !== "string" || typeof row.service_date !== "string") return [];
      const bags = typeof row.expected_bag_count === "number" && row.expected_bag_count > 0 ? row.expected_bag_count : 1;
      return [{
        id: row.id,
        pickupDate: row.service_date.slice(0, 10),
        bags,
        orderId: typeof row.order_id === "string" ? row.order_id : undefined,
        stopId: row.id,
      }];
    });
  }

  const schedule = scheduleWashhqIntake({ pickups, intakeBags });

  let returns = body.returns ?? [];
  if (returns.length === 0 && serviceDate) {
    const { data: rows } = await adminClient
      .from("stops")
      .select("id,kind,lat,lng,seq,status,order_id,expected_bag_count,assigned_driver_id")
      .eq("kind", "laundry_return")
      .eq("service_date", serviceDate);
    returns = (rows ?? []).flatMap((row) => {
      if (row.lat == null || row.lng == null) return [];
      return [{
        id: row.id as string,
        kind: "laundry_return" as const,
        lat: row.lat as number,
        lng: row.lng as number,
        units: (row.expected_bag_count ?? 1) as number,
        orderId: row.order_id ?? undefined,
        status: row.status,
        seq: row.seq,
      }];
    });
    const orderIds = returnOrderIds(returns);
    if (orderIds.length > 0) {
      const { data: pickupRows, error } = await adminClient
        .from("stops")
        .select("order_id,service_date")
        .in("order_id", orderIds)
        .eq("kind", "laundry_pickup");
      if (!error) returns = withHostedPickupDates(returns, pickupRows);
    }
  }

  const dueBackOrder = serviceDate
    ? dueBackOrderFor(
      {
        serviceDate,
        sequence: returns.map((stop, index) => ({
          id: stop.id,
          kind: stop.kind,
          seq: stop.seq ?? index + 1,
          lat: stop.lat,
          lng: stop.lng,
          etaMin: 0,
          waitMin: 0,
          lateMin: 0,
          legMeters: 0,
          legSeconds: 0,
          loadBags: 0,
          loadParcels: 0,
        })),
      },
      returns,
      new Map(schedule.admissions.flatMap((row) => {
        const entries: [string, typeof row][] = [[row.id, row]];
        if (row.orderId) entries.push([row.orderId, row]);
        return entries;
      })),
    )
    : [];

  let plan = null;
  if (serviceDate && (body.driver_id || (body.stops && body.stops.length > 0))) {
    let stops = body.stops ?? [];
    if (stops.length === 0 && body.driver_id) {
      const { data: rows } = await adminClient
        .from("stops")
        .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,retailer_id,store_id,expected_bag_count,parcel_count,completed_at")
        .eq("assigned_driver_id", body.driver_id)
        .eq("service_date", serviceDate)
        .order("seq");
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
          status: row.status,
          seq: row.seq,
          completedAt: (row.completed_at as string | null) ?? null,
        }];
      });
    }
    const orderIds = returnOrderIds(stops);
    if (orderIds.length > 0) {
      const { data: pickupRows, error } = await adminClient
        .from("stops")
        .select("order_id,service_date")
        .in("order_id", orderIds)
        .eq("kind", "laundry_pickup");
      if (!error) stops = withHostedPickupDates(stops, pickupRows);
    }
    const vehicle: Vehicle = body.vehicle ?? {
      bags: 40,
      parcels: 16,
      shiftStartMin: 8 * 60,
      shiftEndMin: 18 * 60,
    };
    const depotPoint = hubPoint(hostedHubForStops(hostedHubs, stops));
    const points = [{ id: "__depot__", ...depotPoint }, ...stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng }))];
    const matrix = await createMatrixGate(adminClient).matrixFor(points, blankToNull(Deno.env.get("MAPBOX_SERVER_TOKEN")));
    plan = withDueBack(
      optimizeRoute({
        depot: depotPoint,
        stops,
        vehicle,
        serviceDate,
        matrix,
      }),
      stops,
      schedule.admissions,
    );
  }

  const throughput = hostedHubs.throughput.enabled && serviceDate
    ? modelWashThroughput({
      hub: hostedHubs.primary,
      serviceDate,
      pickups,
      settings: hostedHubs.throughput,
      intakeBags,
    })
    : null;

  return json({
    contract: ROUTING_API_VERSION,
    ...schedule,
    dueBackOrder: plan?.dueBackOrder ?? dueBackOrder,
    plan,
    persisted: false,
    offers_created: false,
    customer_metrics: hostedHubs.customerMetrics,
    throughput_enabled: hostedHubs.throughput.enabled,
    throughput,
    hubs: hostedHubs.catalog.hubs.map((hub) => ({ id: hub.id, placeholder: hub.placeholder })),
  });
});
