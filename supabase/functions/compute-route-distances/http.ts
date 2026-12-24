import { corsHeaders, json } from "../_shared/cors.ts";
import { computeRouteDistances, type DayOutcome } from "./compute.ts";
import type { ComputeBody, DirectionsResult, DistanceStore, LonLat } from "./types.ts";

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseComputeBody(raw: unknown): { ok: true; body: ComputeBody } | { ok: false } {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { ok: false };
  const obj = raw as Record<string, unknown>;
  const body: ComputeBody = {};
  if ("service_date" in obj && obj.service_date !== undefined) {
    if (typeof obj.service_date !== "string" || !isIsoDate(obj.service_date)) return { ok: false };
    body.serviceDate = obj.service_date;
  }
  if ("driver_id" in obj && obj.driver_id !== undefined) {
    if (typeof obj.driver_id !== "string" || !UUID.test(obj.driver_id)) return { ok: false };
    body.driverId = obj.driver_id.toLowerCase();
  }
  if ("force" in obj && obj.force !== undefined) {
    if (typeof obj.force !== "boolean") return { ok: false };
    body.force = obj.force;
  }
  return { ok: true, body };
}

function isIsoDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function dayJson(day: DayOutcome) {
  return {
    driver_id: day.driverId,
    service_date: day.serviceDate,
    action: day.action,
    status: day.status ?? null,
    stops_excluded: day.stopsExcluded ?? null,
    stops_with_coords: day.stopsWithCoords ?? null,
    stops_total: day.stopsTotal ?? null,
    error: day.error ?? null,
  };
}

export async function handleRequest(
  req: Request,
  deps: {
    authorize: (req: Request, body: string) => Promise<boolean>;
    store: DistanceStore;
    depotId: string;
    mapboxToken: string | null;
    now: () => Date;
    directions: (coords: LonLat[], token: string) => Promise<DirectionsResult>;
  },
): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, 405);

  const text = await req.text();
  const allowed = await deps.authorize(req, text);
  if (!allowed) return json({ ok: false, code: "forbidden" }, 403);

  let raw: unknown = {};
  if (text.trim().length > 0) {
    try {
      raw = JSON.parse(text);
    } catch {
      return json({ ok: false, code: "bad_request" }, 400);
    }
  }
  const parsed = parseComputeBody(raw);
  if (!parsed.ok) return json({ ok: false, code: "bad_request" }, 400);

  try {
    const result = await computeRouteDistances({
      body: parsed.body,
      now: deps.now(),
      depotId: deps.depotId,
      mapboxToken: deps.mapboxToken,
      store: deps.store,
      directions: (coords) => deps.directions(coords, deps.mapboxToken ?? ""),
    });
    if (!result.ok) return json({ ok: false, code: result.code }, 422);
    return json({
      ok: true,
      depot_id: result.depotId,
      service_dates: result.serviceDates,
      days: result.days.map(dayJson),
    });
  } catch {
    return json({ ok: false, code: "error" }, 500);
  }
}
