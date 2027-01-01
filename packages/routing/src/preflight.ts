/**
 * Deploy pre-flight for routing. Simulates a slow, rate-limited, or unavailable
 * Mapbox Matrix and checks that planning still finishes on the fallback matrix.
 * Customer pickup minutes stay unpublished unless Mapbox returned them.
 * The token value is never written into the report.
 */
import { MAPBOX_MATRIX_TIMEOUT_MS, ROUTING_MAPBOX_FALLBACK_ENV } from "./constants.ts";
import { fallbackMatrix } from "./geo.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import {
  defaultMapboxResilience,
  defaultMatrixGuard,
  mapboxFallbackSwitchOn,
  matrixOrFallback,
  redactSecrets,
  type MapboxDegradeReason,
} from "./mapbox.ts";
import { optimizeRoute } from "./optimize.ts";
import { livePickupEtaFromMatrix } from "./quote.ts";
import type { TravelMatrix } from "./types.ts";


export interface RoutingPreflightProbe {
  id: string;
  ok: boolean;
  matrixSource: "mapbox" | "fallback" | "none";
  reason: MapboxDegradeReason | "missing_token" | "ok" | "live_skipped" | "plan" | "customer_eta";
  detail: string;
}

export interface RoutingPreflightReport {
  contract: "routing.v1";
  enabled: boolean;
  switch: typeof ROUTING_MAPBOX_FALLBACK_ENV;
  ready: boolean;
  token_configured: boolean;
  token_name: "MAPBOX_SERVER_TOKEN";
  live: boolean;
  persisted: false;
  offers_created: false;
  probes: RoutingPreflightProbe[];
}

const PROBE_POINTS = [
  { id: "depot", lat: PILOT_DEPOT.lat, lng: PILOT_DEPOT.lng },
  { id: "stop", lat: 33.6846, lng: -117.8412 },
];

function okMatrixResponse(): Response {
  return new Response(JSON.stringify({
    code: "Ok",
    durations: [[0, 120], [120, 0]],
    distances: [[0, 800], [800, 0]],
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function delayedOk(delayMs: number): Promise<Response> {
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  return okMatrixResponse();
}

function reportHasSecret(report: RoutingPreflightReport, token: string | null): boolean {
  if (!token) return false;
  return JSON.stringify(report).includes(token);
}

async function degradedMatrix(
  fetchFn: typeof fetch,
  token: string,
  timeoutMs: number,
): Promise<TravelMatrix> {
  const guard = defaultMatrixGuard();
  guard.resilience = { enabled: true, timeoutMs };
  guard.consecutiveFailures = { count: 0 };
  guard.circuitOpen = { value: false };
  return matrixOrFallback(PROBE_POINTS, token, fallbackMatrix, fetchFn, guard);
}

export async function runRoutingPreflight(input: {
  enabled?: boolean;
  switchValue?: string | null;
  token?: string | null;
  live?: boolean;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): Promise<RoutingPreflightReport> {
  const enabled = input.enabled ?? mapboxFallbackSwitchOn(input.switchValue);
  const token = input.token && input.token.trim().length > 0 ? input.token.trim() : null;
  const timeoutMs = input.timeoutMs && input.timeoutMs > 0 ? input.timeoutMs : 40;
  const live = input.live === true;
  const probes: RoutingPreflightProbe[] = [];
  const probeToken = token ?? "preflight-simulated-token";

  const missing = await matrixOrFallback(PROBE_POINTS, null, fallbackMatrix);
  probes.push({
    id: "missing_token",
    ok: missing.source === "fallback",
    matrixSource: missing.source,
    reason: "missing_token",
    detail: "A missing MAPBOX_SERVER_TOKEN uses the fallback matrix.",
  });

  const slow = await degradedMatrix(async () => delayedOk(timeoutMs + 40), probeToken, timeoutMs);
  probes.push({
    id: "slow_mapbox",
    ok: slow.source === "fallback",
    matrixSource: slow.source,
    reason: "slow",
    detail: "A Mapbox call slower than the timeout uses the fallback matrix.",
  });

  const limited = await degradedMatrix(
    async () => jsonResponse(429, { message: "Too Many Requests" }),
    probeToken,
    timeoutMs,
  );
  probes.push({
    id: "rate_limited",
    ok: limited.source === "fallback",
    matrixSource: limited.source,
    reason: "rate_limited",
    detail: "HTTP 429 uses the fallback matrix and does not retry inside the request.",
  });

  const unavailable = await degradedMatrix(async () => {
    throw new Error("network");
  }, probeToken, timeoutMs);
  probes.push({
    id: "unavailable",
    ok: unavailable.source === "fallback",
    matrixSource: unavailable.source,
    reason: "unavailable",
    detail: "A Mapbox network failure uses the fallback matrix.",
  });

  const serverError = await degradedMatrix(
    async () => jsonResponse(503, { message: "unavailable" }),
    probeToken,
    timeoutMs,
  );
  probes.push({
    id: "mapbox_5xx",
    ok: serverError.source === "fallback",
    matrixSource: serverError.source,
    reason: "unavailable",
    detail: "A Mapbox 5xx uses the fallback matrix.",
  });

  const healthy = await degradedMatrix(async () => okMatrixResponse(), probeToken, MAPBOX_MATRIX_TIMEOUT_MS);
  probes.push({
    id: "healthy_mapbox",
    ok: healthy.source === "mapbox",
    matrixSource: healthy.source,
    reason: "ok",
    detail: "A healthy Mapbox Matrix is kept when the call succeeds.",
  });

  const day = ocPilotDay();
  const plan = optimizeRoute({
    depot: PILOT_DEPOT,
    stops: day.stops,
    vehicle: PILOT_VEHICLE,
    serviceDate: day.serviceDate,
    matrix: fallbackMatrix([
      { id: "__depot__", ...PILOT_DEPOT },
      ...day.stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng })),
    ]),
  });
  probes.push({
    id: "fallback_plan",
    ok: plan.feasible && plan.matrixSource === "fallback" && plan.sequence.length > 0,
    matrixSource: plan.matrixSource,
    reason: "plan",
    detail: "The OC fixture day still sequences on the fallback matrix.",
  });

  const quote = livePickupEtaFromMatrix(
    fallbackMatrix([
      { id: "customer", lat: 33.6846, lng: -117.8412 },
      { id: "driver", lat: PILOT_DEPOT.lat, lng: PILOT_DEPOT.lng },
    ]),
    "customer",
    ["driver"],
  );
  probes.push({
    id: "customer_eta",
    ok: quote.pickupEtaMin == null && quote.pickupEtaReason === "no_live_eta",
    matrixSource: "fallback",
    reason: "customer_eta",
    detail: "Fallback drive times are not returned as customer pickup minutes.",
  });

  if (live && token) {
    const guard = defaultMatrixGuard();
    guard.resilience = defaultMapboxResilience(true);
    guard.consecutiveFailures = { count: 0 };
    guard.circuitOpen = { value: false };
    let liveMatrix: TravelMatrix;
    try {
      liveMatrix = await matrixOrFallback(
        PROBE_POINTS,
        token,
        fallbackMatrix,
        input.fetchFn ?? fetch,
        guard,
      );
    } catch (error) {
      const message = redactSecrets(error instanceof Error ? error.message : "live Mapbox probe failed", token);
      liveMatrix = fallbackMatrix(PROBE_POINTS);
      probes.push({
        id: "live_mapbox",
        ok: true,
        matrixSource: "fallback",
        reason: "unavailable",
        detail: message,
      });
    }
    if (!probes.some((probe) => probe.id === "live_mapbox")) {
      probes.push({
        id: "live_mapbox",
        ok: liveMatrix.source === "mapbox" || liveMatrix.source === "fallback",
        matrixSource: liveMatrix.source,
        reason: liveMatrix.source === "mapbox" ? "ok" : "unavailable",
        detail: liveMatrix.source === "mapbox"
          ? "Live Mapbox Matrix answered."
          : "Live Mapbox did not answer; routing would use the fallback matrix.",
      });
    }
  } else {
    probes.push({
      id: "live_mapbox",
      ok: true,
      matrixSource: "none",
      reason: "live_skipped",
      detail: live
        ? "Live Mapbox was skipped because MAPBOX_SERVER_TOKEN is unset."
        : "Live Mapbox was not requested. Simulated probes cover slow, rate-limited, and unavailable.",
    });
  }

  const report: RoutingPreflightReport = {
    contract: "routing.v1",
    enabled,
    switch: ROUTING_MAPBOX_FALLBACK_ENV,
    ready: probes.every((probe) => probe.ok),
    token_configured: token != null,
    token_name: "MAPBOX_SERVER_TOKEN",
    live: live && token != null,
    persisted: false,
    offers_created: false,
    probes,
  };
  if (reportHasSecret(report, token)) {
    return {
      ...report,
      ready: false,
      probes: [...report.probes, {
        id: "token_redacted",
        ok: false,
        matrixSource: "none",
        reason: "unavailable",
        detail: "Pre-flight report contained a token value.",
      }],
    };
  }
  return report;
}
