import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { createMatrixGate } from "../_shared/routingMatrix.ts";
import { bagSubtotalCents } from "../../../packages/utils/src/ladder.ts";
import {
  attachStoredPickupWindows,
  DEFAULT_BAGS,
  DEFAULT_PARCELS,
  DEFAULT_SHIFT_START_MIN,
  MIN_ETA_SAMPLES,
  ocPilotUnitEconomics,
  ON_DEMAND_PAY_BASE_CENTS,
  ON_DEMAND_PAY_MILE_CENTS,
  ON_DEMAND_PAY_MINIMUM_CENTS,
  ON_DEMAND_PAY_MINUTE_CENTS,
  orderKeyFor,
  pickupWindowsFromSettings,
  ROUTING_API_VERSION,
  SCHEDULED_SHIFT_END_MIN,
  scoreUnitEconomics,
  WASHHQ_PLACEHOLDER,
  type EtaModel,
  type HostedReplayStop,
  type OnDemandPayRates,
  type OrderMoney,
  type RoutingStop,
  type TravelMatrix,
  type UnitEconomicsReport,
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

function cents(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stopFromRow(row: Record<string, unknown>): (HostedReplayStop & { acceptedAt?: string | null }) | null {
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
    completedAt: (row.completed_at as string | null) ?? null,
    acceptedAt: (row.accepted_at as string | null) ?? null,
  };
}

function payFromSettings(value: unknown): OnDemandPayRates {
  const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    baseCents: typeof row.pay_base_cents === "number" ? row.pay_base_cents : ON_DEMAND_PAY_BASE_CENTS,
    minuteCents: typeof row.pay_minute_cents === "number" ? row.pay_minute_cents : ON_DEMAND_PAY_MINUTE_CENTS,
    mileCents: typeof row.pay_mile_cents === "number" ? row.pay_mile_cents : ON_DEMAND_PAY_MILE_CENTS,
    minimumCents: typeof row.pay_minimum_cents === "number" ? row.pay_minimum_cents : ON_DEMAND_PAY_MINIMUM_CENTS,
  };
}

function fixtureReport(): UnitEconomicsReport {
  return ocPilotUnitEconomics({ bagSubtotalCents });
}

function responseBody(input: {
  enabled: boolean;
  source: "fixture" | "hosted" | "supplied";
  report: UnitEconomicsReport;
  fixtureReport?: UnitEconomicsReport;
}) {
  return {
    contract: ROUTING_API_VERSION,
    enabled: input.enabled,
    reason: input.enabled ? "routing_unit_economics is on" : "routing_unit_economics is off",
    persisted: false as const,
    offers_created: false as const,
    fixture: input.report.fixture,
    source: input.source,
    rates: input.report.rates,
    payRates: input.report.payRates,
    washCostPerBagCents: input.report.washCostPerBagCents,
    scheduledPaySet: input.report.scheduledPaySet,
    routes: input.report.routes,
    orders: input.report.orders,
    shifts: input.report.shifts,
    totals: input.report.totals,
    gap: input.report.gap,
    ...(input.fixtureReport ? { fixtureReport: input.fixtureReport } : {}),
  };
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "score-unit-economics");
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
    service_date?: string;
    stops?: RoutingStop[];
    vehicle?: Vehicle;
    orders?: OrderMoney[];
    wash_cost_per_bag_cents?: number | null;
    persist?: boolean;
  };
  if (body.fixture && body.fixture !== "oc-pilot-day") return json({ error: "unknown fixture" }, 400);
  if (body.service_date && !asDate(body.service_date)) return json({ error: "service_date must be YYYY-MM-DD" }, 400);
  if (!body.fixture && !body.service_date && !(body.stops && body.stops.length > 0)) {
    return json({ error: "service_date, fixture, or stops required" }, 400);
  }

  const { data: flagRow } = await adminClient.from("app_settings").select("value").eq("key", "routing_unit_economics").maybeSingle();
  const enabled = (flagRow?.value as { enabled?: boolean } | null)?.enabled === true;
  const { data: payRow } = await adminClient.from("app_settings").select("value").eq("key", "on_demand").maybeSingle();
  const pay = payFromSettings(payRow?.value);
  const wash = typeof body.wash_cost_per_bag_cents === "number" ? body.wash_cost_per_bag_cents : null;
  const fixture = fixtureReport();

  if (body.fixture === "oc-pilot-day" && !body.service_date) {
    return json(responseBody({
      enabled,
      source: "fixture",
      report: { ...fixture, payRates: pay },
      fixtureReport: fixture,
    }));
  }

  const serviceDate = body.service_date ?? fixture.serviceDate;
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

  const supplied = body.stops && body.stops.length > 0;
  let stops: Array<HostedReplayStop & { acceptedAt?: string | null }> = [];
  if (supplied) {
    stops = body.stops ?? [];
  } else {
    const { data: rows } = await adminClient
      .from("stops")
      .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,retailer_id,store_id,expected_bag_count,parcel_count,assigned_driver_id,zip,accepted_at,completed_at")
      .eq("service_date", serviceDate)
      .order("seq");
    stops = (rows ?? []).flatMap((row) => {
      const stop = stopFromRow(row as Record<string, unknown>);
      return stop ? [stop] : [];
    });
  }

  const pickupOrderIds = [...new Set(stops.flatMap((stop) => stop.kind === "laundry_pickup" && stop.orderId ? [stop.orderId] : []))];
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
  const hostedStops = attachStoredPickupWindows(stops, { scheduledForByOrder, onDemandOrderIds, windows });

  const orders = body.orders ?? await loadOrderMoney(hostedStops);
  const matrix = hostedStops.length > 0 ? await matrixFor(hostedStops) : undefined;
  const report = scoreUnitEconomics({
    serviceDate,
    stops: hostedStops,
    depot: depotPoint,
    vehicle,
    orders,
    washCostPerBagCents: wash,
    pay,
    fixture: false,
    matrix,
    etaModel,
  });

  return json(responseBody({
    enabled,
    source: supplied ? "supplied" : "hosted",
    report,
    fixtureReport: fixture,
  }));

  async function loadOrderMoney(stopsForMoney: RoutingStop[]): Promise<OrderMoney[]> {
    const laundryIds = [...new Set(stopsForMoney.flatMap((stop) => stop.orderId ? [stop.orderId] : []))];
    const retailIds = [...new Set(stopsForMoney.flatMap((stop) => stop.retailOrderId ? [stop.retailOrderId] : []))];
    const shopIds = [...new Set(stopsForMoney.flatMap((stop) => stop.shopOrderId ? [stop.shopOrderId] : []))];
    const money = new Map<string, OrderMoney>();
    for (const stop of stopsForMoney) {
      const key = orderKeyFor(stop);
      if (!key || money.has(key)) continue;
      money.set(key, {
        orderKey: key,
        kind: key.startsWith("shop:") ? "shop" : key.startsWith("retail:") ? "retail" : "laundry",
        revenueCents: null,
        revenueSource: "unknown",
        bags: stop.kind === "laundry_pickup" || stop.kind === "laundry_return" ? stop.units : null,
        recordedPayCents: null,
        tipsCents: null,
      });
    }

    if (laundryIds.length > 0) {
      const { data, error } = await adminClient
        .from("orders")
        .select("id,amount_cents,bag_count,tip_cents,tip_status")
        .in("id", laundryIds);
      if (!error) {
        for (const order of data ?? []) {
          const key = `laundry:${order.id}`;
          const row = money.get(key);
          if (!row) continue;
          const amount = cents(order.amount_cents);
          row.revenueCents = amount;
          row.revenueSource = amount == null ? "unknown" : "hosted_amount";
          row.bags = typeof order.bag_count === "number" ? order.bag_count : row.bags;
          row.tipsCents = order.tip_status === "succeeded" ? cents(order.tip_cents) : null;
        }
      }
      const { data: jobs, error: jobError } = await adminClient
        .from("jobs")
        .select("id,order_id")
        .in("order_id", laundryIds);
      if (!jobError && jobs && jobs.length > 0) {
        const jobIds = jobs.map((job) => job.id as string);
        const orderByJob = new Map(jobs.map((job) => [job.id as string, job.order_id as string]));
        const { data: offers, error: offerError } = await adminClient
          .from("job_offers")
          .select("job_id,pay_cents,state")
          .in("job_id", jobIds)
          .eq("state", "accepted");
        if (!offerError) {
          const payByOrder = new Map<string, number>();
          for (const offer of offers ?? []) {
            const orderId = orderByJob.get(offer.job_id as string);
            const payCents = cents(offer.pay_cents);
            if (!orderId || payCents == null) continue;
            payByOrder.set(orderId, (payByOrder.get(orderId) ?? 0) + payCents);
          }
          for (const [orderId, payCents] of payByOrder) {
            const row = money.get(`laundry:${orderId}`);
            if (row) row.recordedPayCents = payCents;
          }
        }
      }
    }

    if (shopIds.length > 0) {
      const { data, error } = await adminClient
        .from("shop_orders")
        .select("id,delivery_cents")
        .in("id", shopIds);
      if (!error) {
        for (const order of data ?? []) {
          const row = money.get(`shop:${order.id}`);
          if (!row) continue;
          const delivery = cents(order.delivery_cents);
          row.revenueCents = delivery;
          row.revenueSource = delivery == null ? "unknown" : "delivery_fee";
        }
      }
    }

    if (retailIds.length > 0) {
      for (const id of retailIds) {
        const row = money.get(`retail:${id}`);
        if (row) {
          row.revenueCents = null;
          row.revenueSource = "unknown";
        }
      }
    }

    return [...money.values()];
  }
});
