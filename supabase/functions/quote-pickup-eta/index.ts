import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { createMatrixGate } from "../_shared/routingMatrix.ts";
import {
  livePickupEtaFromMatrix,
  missingPickupEta,
  nearestQuoteDrivers,
  quoteEtaSkipReason,
  QUOTE_DRIVER_FIX_MAX_AGE_MS,
  ROUTING_API_VERSION,
  SCHEDULED_DAYS,
  SCHEDULED_END,
  SCHEDULED_START,
  type PickupEtaReason,
} from "../../../packages/routing/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZIP = /^[0-9]{5}$/;

function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function scheduledBlock(coverage: Record<string, unknown> | null) {
  const scheduled = asRecord(coverage?.scheduled) ?? {};
  const days = Array.isArray(scheduled.days) ? scheduled.days : [...SCHEDULED_DAYS];
  const windows = Array.isArray(scheduled.windows) ? scheduled.windows : [];
  return {
    days,
    start: asString(scheduled.start) ?? SCHEDULED_START,
    end: asString(scheduled.end) ?? SCHEDULED_END,
    windows,
  };
}

function onDemandBlock(coverage: Record<string, unknown> | null) {
  const onDemand = asRecord(coverage?.onDemand) ?? {};
  return {
    open: onDemand.open === true,
    reason: asString(onDemand.reason) ?? "off",
    opensAt: onDemand.opensAt ?? null,
    closedFor: asString(onDemand.closedFor),
    opens: asString(onDemand.opens) ?? "08:00",
    closes: asString(onDemand.closes) ?? "20:00",
  };
}

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "quote-pickup-eta");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const authorization = req.headers.get("Authorization") ?? "";
  const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const adminClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const token = authorization.replace(/^Bearer\s+/i, "");
  const { data: { user } } = await userClient.auth.getUser(token);
  if (!user) return json({ error: "sign in required" }, 401);

  const { data: profile } = await adminClient.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  const isAdmin = profile?.is_admin === true;

  const body = await req.json().catch(() => null) as {
    address_id?: unknown;
    zip?: unknown;
    lat?: unknown;
    lng?: unknown;
  } | null;
  if (!body) return json({ error: "bad request" }, 400);

  const addressId = typeof body.address_id === "string" && UUID.test(body.address_id) ? body.address_id : null;
  let zip = typeof body.zip === "string" && ZIP.test(body.zip) ? body.zip : null;
  let lat = asNumber(body.lat);
  let lng = asNumber(body.lng);
  let coverage: Record<string, unknown> | null = null;
  let enabled = false;

  if (addressId) {
    const { data, error } = await userClient.rpc("quote_pickup_context", { p_address: addressId });
    if (error || !asRecord(data)) return json({ error: "address not found" }, 404);
    coverage = asRecord(data);
    zip = asString(coverage?.zip);
    lat = asNumber(coverage?.lat);
    lng = asNumber(coverage?.lng);
    enabled = coverage?.enabled === true;
  } else if (isAdmin && zip && lat != null && lng != null) {
    const { data, error } = await adminClient.rpc("quote_pickup_coverage", { p_zip: zip });
    if (error || !asRecord(data)) return json({ error: "coverage unavailable" }, 500);
    coverage = asRecord(data);
    const { data: flag } = await adminClient.rpc("routing_quote_enabled");
    enabled = flag === true;
    const { data: setting } = await adminClient.from("app_settings").select("value").eq("key", "on_demand").maybeSingle();
    const masterOn = asRecord(setting?.value)?.enabled === true;
    const onDemand = asRecord(coverage?.onDemand);
    if (coverage && onDemand) {
      coverage = {
        ...coverage,
        onDemand: {
          ...onDemand,
          open: masterOn && onDemand.areaOpen === true,
          reason: masterOn ? (asString(onDemand.reason) ?? "off") : "off",
        },
      };
    }
  } else {
    return json({ error: "address_id required" }, 400);
  }

  const inPilotArea = coverage?.inPilotArea === true;
  const closedFor = asString(coverage?.closedFor);
  const onDemand = onDemandBlock(coverage);
  const skip = quoteEtaSkipReason({
    inPilotArea,
    hasPin: lat != null && lng != null,
    closedFor,
    onDemandReason: closedFor ? "closed_date" : onDemand.reason === "hours" || onDemand.reason === "area" ? onDemand.reason : null,
  });

  let eta = skip ? missingPickupEta(skip) : missingPickupEta("no_driver");
  let matrixSource: "mapbox" | "fallback" | "none" = "none";
  let cached = false;
  let driversConsidered = 0;

  if (!skip && lat != null && lng != null) {
    const freshAfter = new Date(Date.now() - QUOTE_DRIVER_FIX_MAX_AGE_MS).toISOString();
    const { data: rows } = await adminClient
      .from("driver_locations")
      .select("driver_id,lat,lng,seen_at")
      .gt("seen_at", freshAfter);
    const drivers = nearestQuoteDrivers(
      { lat, lng },
      (rows ?? []).flatMap((row) => {
        if (typeof row.lat !== "number" || typeof row.lng !== "number") return [];
        return [{ id: String(row.driver_id), lat: row.lat, lng: row.lng }];
      }),
    );
    driversConsidered = drivers.length;
    if (drivers.length === 0) {
      eta = missingPickupEta("no_driver");
    } else {
      const points = [
        { id: "customer", lat, lng },
        ...drivers.map((driver, index) => ({ id: `d${index}`, lat: driver.lat, lng: driver.lng })),
      ];
      const result = await createMatrixGate(adminClient).matrixForResult(
        points,
        blankToNull(Deno.env.get("MAPBOX_SERVER_TOKEN")),
      );
      cached = result.cached;
      matrixSource = result.matrix.source;
      eta = livePickupEtaFromMatrix(
        result.matrix,
        "customer",
        drivers.map((_, index) => `d${index}`),
      );
    }
  }

  const pickupEtaReason: PickupEtaReason = eta.pickupEtaReason;
  return json({
    contract: ROUTING_API_VERSION,
    enabled,
    offers_created: false,
    zip,
    inPilotArea,
    city: asString(coverage?.city),
    closedFor,
    onDemand,
    scheduled: scheduledBlock(coverage),
    pickupEtaMin: eta.pickupEtaMin,
    pickupEtaSeconds: eta.pickupEtaSeconds,
    pickupEtaMeters: eta.pickupEtaMeters,
    pickupEtaSource: eta.pickupEtaSource,
    pickupEtaReason,
    pickupEtaBasis: eta.pickupEtaBasis,
    matrixSource,
    cached,
    driversConsidered,
  });
});
