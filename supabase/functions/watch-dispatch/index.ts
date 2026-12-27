import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { stripeConfigured } from "../_shared/clients.ts";
import { settleEndedHolds } from "../_shared/jobPayments.ts";
import {
  fixtureWatchdogSnapshot,
  recoverGpsDropouts,
  redispatchStuckWork,
  ROUTING_API_VERSION,
  routingDispatchWatchdogAutoRecover,
  routingDispatchWatchdogEnabled,
  scanDispatchWatchdog,
  WASHHQ_PLACEHOLDER,
  DEFAULT_BAGS,
  DEFAULT_PARCELS,
  DEFAULT_SHIFT_START_MIN,
  SCHEDULED_SHIFT_END_MIN,
  type RecoveryDriver,
  type RecoveryStop,
  type WatchdogDriverSnapshot,
  type WatchdogHoldSnapshot,
  type WatchdogJobSnapshot,
  type WatchdogStopSnapshot,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

const DEFAULT_VEHICLE = {
  bags: DEFAULT_BAGS,
  parcels: DEFAULT_PARCELS,
  shiftStartMin: DEFAULT_SHIFT_START_MIN,
  shiftEndMin: SCHEDULED_SHIFT_END_MIN,
};

function pacificMinute(iso: string): number {
  const at = new Date(iso);
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)) {
    parts[part.type] = part.value;
  }
  return (Number(parts.hour) % 24) * 60 + Number(parts.minute);
}

function pacificDate(iso: string): string {
  const at = new Date(iso);
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at)) {
    parts[part.type] = part.value;
  }
  return `${parts.year}-${parts.month}-${parts.day}`;
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "watch-dispatch");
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

  const { data: setting } = await adminClient.from("app_settings").select("value").eq("key", "routing_dispatch_watchdog").maybeSingle();
  const enabled = routingDispatchWatchdogEnabled(setting?.value);
  const autoRecover = routingDispatchWatchdogAutoRecover(setting?.value);

  const body = await req.json().catch(() => ({})) as {
    now?: string;
    service_date?: string;
    recover?: boolean;
    already_applied?: string[];
    fixture?: string;
    jobs?: WatchdogJobSnapshot[];
    stops?: WatchdogStopSnapshot[];
    drivers?: WatchdogDriverSnapshot[];
    holds?: WatchdogHoldSnapshot[];
  };

  const nowIso = body.now && !Number.isNaN(new Date(body.now).getTime()) ? body.now : new Date().toISOString();
  const serviceDate = body.service_date && /^\d{4}-\d{2}-\d{2}$/.test(body.service_date)
    ? body.service_date
    : pacificDate(nowIso);

  let jobs = body.jobs ?? [];
  let stops = body.stops ?? [];
  let drivers = body.drivers ?? [];
  let holds = body.holds ?? [];

  if (body.fixture === "watchdog-day" && jobs.length === 0 && stops.length === 0) {
    const fixture = fixtureWatchdogSnapshot(nowIso);
    jobs = fixture.jobs;
    stops = fixture.stops;
    drivers = fixture.drivers;
    holds = fixture.holds;
  } else if (jobs.length === 0 && stops.length === 0 && holds.length === 0 && body.fixture !== "watchdog-day") {
    const { data: jobRows } = await adminClient
      .from("jobs")
      .select("id,state,mode,driver_id,order_id,search_started_at,created_at,hold_confirmed_at,ended_at");
    jobs = (jobRows ?? []).map((row) => ({
      jobId: row.id as string,
      state: String(row.state ?? ""),
      mode: String(row.mode ?? ""),
      driverId: (row.driver_id as string | null) ?? null,
      orderId: (row.order_id as string | null) ?? null,
      searchStartedAt: (row.search_started_at as string | null) ?? null,
      createdAt: String(row.created_at ?? nowIso),
      holdConfirmedAt: (row.hold_confirmed_at as string | null) ?? null,
      endedAt: (row.ended_at as string | null) ?? null,
    }));

    const { data: stopRows } = await adminClient
      .from("stops")
      .select("id,kind,status,service_date,assigned_driver_id,order_id,retail_order_id,shop_order_id,arrived_at,completed_at")
      .eq("service_date", serviceDate);
    stops = (stopRows ?? []).map((row) => ({
      id: row.id as string,
      kind: String(row.kind ?? ""),
      status: String(row.status ?? ""),
      serviceDate: String(row.service_date ?? serviceDate),
      assignedDriverId: (row.assigned_driver_id as string | null) ?? null,
      orderId: (row.order_id as string | null) ?? null,
      retailOrderId: (row.retail_order_id as string | null) ?? null,
      shopOrderId: (row.shop_order_id as string | null) ?? null,
      arrivedAt: (row.arrived_at as string | null) ?? null,
      completedAt: (row.completed_at as string | null) ?? null,
    }));

    const openByDriver = new Map<string, string[]>();
    for (const stop of stops) {
      if (!stop.assignedDriverId) continue;
      if (stop.status === "completed" || stop.status === "exception") continue;
      const list = openByDriver.get(stop.assignedDriverId) ?? [];
      list.push(stop.id);
      openByDriver.set(stop.assignedDriverId, list);
    }
    const driverIds = [...openByDriver.keys()];
    if (driverIds.length > 0) {
      const { data: locations } = await adminClient
        .from("driver_locations")
        .select("driver_id,seen_at")
        .in("driver_id", driverIds);
      const { data: profiles } = await adminClient
        .from("profiles")
        .select("id,full_name")
        .in("id", driverIds);
      const seen = new Map((locations ?? []).map((row) => [row.driver_id as string, row.seen_at as string | null]));
      const names = new Map((profiles ?? []).map((row) => [row.id as string, (row.full_name as string | null) ?? null]));
      drivers = driverIds.map((driverId) => ({
        driverId,
        name: names.get(driverId) ?? null,
        seenAt: seen.get(driverId) ?? null,
        online: seen.has(driverId),
        openStopIds: openByDriver.get(driverId) ?? [],
      }));
    }

    const { data: holdRows } = await adminClient
      .from("job_charges")
      .select("id,job_id,kind,status,stripe_payment_intent_id,capture_before,created_at")
      .eq("kind", "hold")
      .in("status", ["new", "held"]);
    const jobById = new Map(jobs.map((job) => [job.jobId, job]));
    holds = (holdRows ?? []).map((row) => {
      const job = jobById.get(row.job_id as string);
      return {
        chargeId: row.id as string,
        jobId: row.job_id as string,
        kind: String(row.kind ?? "hold"),
        status: String(row.status ?? ""),
        intentPlaced: typeof row.stripe_payment_intent_id === "string" && row.stripe_payment_intent_id.length > 0,
        captureBefore: (row.capture_before as string | null) ?? null,
        createdAt: String(row.created_at ?? nowIso),
        jobState: job?.state ?? "",
        jobEndedAt: job?.endedAt ?? null,
      };
    });
  }

  const scan = scanDispatchWatchdog({
    nowIso,
    serviceDate,
    jobs,
    stops,
    drivers,
    holds,
    enabled,
    autoRecover,
    recover: body.recover === true,
    alreadyApplied: body.already_applied ?? [],
  });

  let holdRecovery: "skipped" | "settled" | "not_configured" | "failed" = "skipped";
  let holdsSettled = 0;
  const pendingHolds = scan.recoveries.filter((row) =>
    !row.alreadyApplied && (row.action === "settle_ended_hold" || row.action === "release_unplaced_hold")
  );
  if (pendingHolds.length > 0) {
    if (!stripeConfigured()) {
      holdRecovery = "not_configured";
    } else {
      try {
        const settled = await settleEndedHolds(null);
        holdsSettled = settled.settled;
        holdRecovery = settled.failed.length > 0 ? "failed" : "settled";
      } catch {
        holdRecovery = "failed";
      }
    }
  }

  const dropoutIds = scan.alerts.filter((row) => row.kind === "gps_dropout" && row.driverId).map((row) => row.driverId!);
  let gpsRecovery = null;
  let dispatchRecovery = null;
  if (scan.recoveries.some((row) => !row.alreadyApplied && row.action === "recover_offline_driver") && dropoutIds.length > 0) {
    const { data: depot } = await adminClient.from("depots").select("lat,lng").eq("id", "washhq").maybeSingle();
    const depotPoint = depot?.lat != null && depot?.lng != null
      ? { lat: depot.lat as number, lng: depot.lng as number }
      : WASHHQ_PLACEHOLDER;
    const { data: liveStops } = await adminClient
      .from("stops")
      .select("id,kind,lat,lng,status,order_id,retail_order_id,shop_order_id,expected_bag_count,parcel_count,assigned_driver_id,completed_at,seq,zip")
      .eq("service_date", serviceDate);
    const recoveryStops: RecoveryStop[] = (liveStops ?? []).flatMap((row) => {
      if (row.lat == null || row.lng == null) return [];
      return [{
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
      }];
    });
    const recoveryDrivers: RecoveryDriver[] = [...new Set(recoveryStops.map((stop) => stop.assignedDriverId).filter((id): id is string => !!id))]
      .sort()
      .map((driverId) => ({ driverId, vehicle: DEFAULT_VEHICLE, online: !dropoutIds.includes(driverId) }));
    if (recoveryStops.length > 0 && recoveryDrivers.length > 0) {
      gpsRecovery = recoverGpsDropouts({
        serviceDate,
        nowMin: pacificMinute(nowIso),
        stops: recoveryStops,
        drivers: recoveryDrivers,
        dropoutDriverIds: dropoutIds,
        depot: depotPoint,
      });
    }
  }

  if (scan.recoveries.some((row) => !row.alreadyApplied && row.action === "redispatch_remaining")) {
    const { data: depot } = await adminClient.from("depots").select("lat,lng").eq("id", "washhq").maybeSingle();
    const depotPoint = depot?.lat != null && depot?.lng != null
      ? { lat: depot.lat as number, lng: depot.lng as number }
      : WASHHQ_PLACEHOLDER;
    const { data: liveStops } = await adminClient
      .from("stops")
      .select("id,kind,lat,lng,status,order_id,retail_order_id,shop_order_id,expected_bag_count,parcel_count,assigned_driver_id,seq,zip")
      .eq("service_date", serviceDate);
    const openStops = (liveStops ?? []).flatMap((row) => {
      if (row.lat == null || row.lng == null) return [];
      if (row.status === "completed" || row.status === "exception") return [];
      return [{
        id: row.id as string,
        kind: row.kind as RecoveryStop["kind"],
        lat: row.lat as number,
        lng: row.lng as number,
        units: (row.expected_bag_count ?? row.parcel_count ?? 1) as number,
        orderId: (row.order_id as string | null) ?? undefined,
        retailOrderId: (row.retail_order_id as string | null) ?? undefined,
        shopOrderId: (row.shop_order_id as string | null) ?? undefined,
        seq: (row.seq as number | null) ?? undefined,
        zip: (row.zip as string | null) ?? undefined,
      }];
    });
    const driverIds = [...new Set((liveStops ?? []).map((row) => row.assigned_driver_id).filter((id): id is string => typeof id === "string"))].sort();
    if (openStops.length > 0 && driverIds.length > 0) {
      dispatchRecovery = redispatchStuckWork({
        serviceDate,
        depot: depotPoint,
        stops: openStops,
        drivers: driverIds.map((driverId) => ({ driverId, vehicle: DEFAULT_VEHICLE })),
      });
    }
  }

  return json({
    contract: ROUTING_API_VERSION,
    ...scan,
    hold_recovery: holdRecovery,
    holds_settled: holdsSettled,
    gps_recovery: gpsRecovery,
    dispatch_recovery: dispatchRecovery,
    persisted: false,
    offers_created: false,
    assignments_written: false,
    stripe_webhook_mutated: false,
  });
});
