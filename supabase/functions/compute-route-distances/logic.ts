import type { LegWrite, LonLat, ResolvedStop, RouteKind, StopInput } from "./types.ts";
import type { DirectionsResult } from "./types.ts";

/**
 * Sentinel written by migration 0005 when an address or retailer location is
 * missing:
 *   v_lat := coalesce(v_lat, 33.73);
 *   v_lng := coalesce(v_lng, -117.87);
 * (also coalesce(l.lat, 33.73) / coalesce(l.lng, -117.87) and the retail
 * dropoff coalesce). It is a known placeholder, not a depot and not a stop
 * to route. Do not use it as a coordinate source.
 */
export const PLACEHOLDER_LAT = 33.73;
export const PLACEHOLDER_LNG = -117.87;

/** Comparison slack for the sentinel only. Not a location. */
export const PLACEHOLDER_MATCH_EPSILON = 1e-6;

/** Mapbox Directions mapbox/driving accepts at most this many coordinates. */
export const MAX_COORDINATES = 25;

/** Straight line to road miles, the same 1.3 the route planner and dispatch use. */
export const ROAD_FACTOR = 1.3;
/** The map answered, and there is no road. A guess there would be made up, so the day stays unmeasured. */
const NO_ROAD = new Set(["NoRoute", "NoSegment", "InvalidInput"]);
export const canEstimate = (code: string): boolean => !NO_ROAD.has(code);
/** How many nights back the job looks for a day it still has to measure. */
export const NIGHTS_BACK = 7;

export const LAUNDRY_KINDS = new Set(["laundry_pickup", "laundry_return"]);
export const RETAIL_KINDS = new Set(["retail_store_pickup", "retail_dropoff"]);

const LEGACY_DEFAULT_SOURCE = "legacy_default";

export function isPlaceholderCoordinate(lat: number, lng: number): boolean {
  return Math.abs(lat - PLACEHOLDER_LAT) <= PLACEHOLDER_MATCH_EPSILON
    && Math.abs(lng - PLACEHOLDER_LNG) <= PLACEHOLDER_MATCH_EPSILON;
}

export function chunkCoordinates<T>(points: readonly T[], max = MAX_COORDINATES): T[][] {
  if (max < 2) throw new Error("chunk size must be at least 2");
  if (points.length <= max) return [points.slice()];
  const chunks: T[][] = [];
  let start = 0;
  while (start < points.length - 1) {
    const end = Math.min(start + max, points.length);
    chunks.push(points.slice(start, end));
    if (end >= points.length) break;
    start = end - 1;
  }
  return chunks;
}

function timeValue(iso: string | null): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
}

function compareStops(a: StopInput, b: StopInput): number {
  const byTime = timeValue(a.completedAt) - timeValue(b.completedAt);
  if (byTime !== 0) return byTime;
  if (a.seq !== b.seq) return a.seq - b.seq;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function finitePair(lat: number | null, lng: number | null): LonLat | null {
  if (lat == null || lng == null) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function retailerFallback(stop: StopInput, retailers: ReadonlyMap<string, LonLat>): LonLat | null {
  if (stop.kind !== "retail_store_pickup" || !stop.retailerId) return null;
  const loc = retailers.get(stop.retailerId);
  if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) return null;
  if (isPlaceholderCoordinate(loc.lat, loc.lng)) return null;
  return { lat: loc.lat, lng: loc.lng };
}

/** Null when the stop must be left out of every route. */
export function resolveStop(stop: StopInput, retailers: ReadonlyMap<string, LonLat>): ResolvedStop | null {
  if (stop.coordSource === LEGACY_DEFAULT_SOURCE) return null;
  const direct = finitePair(stop.lat, stop.lng);
  if (direct && !isPlaceholderCoordinate(direct.lat, direct.lng)) {
    return { ...stop, lat: direct.lat, lng: direct.lng };
  }
  const fallback = retailerFallback(stop, retailers);
  if (!fallback) return null;
  return { ...stop, lat: fallback.lat, lng: fallback.lng };
}

export function partitionStops(
  stops: readonly StopInput[],
  retailers: ReadonlyMap<string, LonLat>,
): { included: ResolvedStop[]; excluded: number } {
  const included: ResolvedStop[] = [];
  let excluded = 0;
  for (const stop of [...stops].sort(compareStops)) {
    const resolved = resolveStop(stop, retailers);
    if (resolved) included.push(resolved);
    else excluded += 1;
  }
  return { included, excluded };
}

export function isAfter(later: string | null, earlier: string | null): boolean {
  if (!later || !earlier) return true;
  const a = Date.parse(later);
  const b = Date.parse(earlier);
  if (Number.isNaN(a) || Number.isNaN(b)) return true;
  return a > b;
}

export function isStale(input: {
  force: boolean;
  computedAt: string | null;
  status: string | null;
  stopsUpdatedAt: string | null;
  depotUpdatedAt: string | null;
}): boolean {
  if (input.force) return true;
  if (!input.computedAt || input.status === "failed" || input.status === "estimated") return true;
  return isAfter(input.stopsUpdatedAt, input.computedAt)
    || isAfter(input.depotUpdatedAt, input.computedAt);
}

export function laCalendarDate(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addCalendarDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const shifted = new Date(Date.UTC(year!, (month ?? 1) - 1, (day ?? 1) + days));
  return shifted.toISOString().slice(0, 10);
}

/** Today and the week before it. A day that is already measured is skipped, so this only fills in what an outage left. */
export function defaultServiceDates(now: Date): string[] {
  const today = laCalendarDate(now);
  return Array.from({ length: NIGHTS_BACK + 1 }, (_, i) => addCalendarDays(today, i - NIGHTS_BACK));
}

export async function hashRoute(depot: LonLat, stops: readonly ResolvedStop[]): Promise<string> {
  const lines = [
    `${depot.lat},${depot.lng}`,
    ...stops.map((stop) => `${stop.id},${stop.kind},${stop.lat},${stop.lng}`),
  ];
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(lines.join("\n")));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Out from WashHQ, each stop in order, and back: straight lines, times ROAD_FACTOR. An estimate, and stored as one. */
export function estimateRoute(depot: LonLat, stops: readonly LonLat[]): number {
  if (stops.length === 0) return 0;
  const rad = (deg: number) => deg * Math.PI / 180, path = [depot, ...stops, depot];
  return Math.round(ROAD_FACTOR * path.slice(1).reduce((sum, to, i) => {
    const from = path[i]!, h = Math.sin(rad(to.lat - from.lat) / 2) ** 2 + Math.cos(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.sin(rad(to.lng - from.lng) / 2) ** 2;
    return sum + 2 * 6371008.8 * Math.asin(Math.sqrt(h));
  }, 0));
}

type Waypoint = LonLat & { stopId: string | null };

function roundNonNegative(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

/**
 * Laundry returns leave the depot on the van. Retail parcels are picked up at
 * stores, so they are not aboard at the depot. Each pickup adds one stop of
 * load when the van leaves; each return or dropoff removes one. A leg is empty
 * when the load at the start of the leg is zero.
 */
function emptyFlags(stops: readonly ResolvedStop[], count: number): boolean[] {
  let load = stops.filter((stop) => stop.kind === "laundry_return").length;
  const flags: boolean[] = [];
  for (let index = 0; index < count; index++) {
    flags.push(load === 0);
    const arrival = stops[index];
    if (!arrival) continue;
    if (arrival.kind === "laundry_pickup" || arrival.kind === "retail_store_pickup") load += 1;
    else if (arrival.kind === "laundry_return" || arrival.kind === "retail_dropoff") load = Math.max(0, load - 1);
  }
  return flags;
}

export async function measureRoute(
  depot: LonLat,
  stops: readonly ResolvedStop[],
  routeKind: RouteKind,
  directions: (coords: LonLat[]) => Promise<DirectionsResult>,
): Promise<{ ok: true; meters: number; legs: LegWrite[] } | { ok: false; code: string }> {
  if (stops.length === 0) return { ok: true, meters: 0, legs: [] };

  const waypoints: Waypoint[] = [
    { lat: depot.lat, lng: depot.lng, stopId: null },
    ...stops.map((stop) => ({ lat: stop.lat, lng: stop.lng, stopId: stop.id })),
    { lat: depot.lat, lng: depot.lng, stopId: null },
  ];
  const chunks = chunkCoordinates(waypoints);
  const raw: { meters: number; seconds: number; fromStopId: string | null; toStopId: string | null }[] = [];

  for (const chunk of chunks) {
    const result = await directions(chunk.map((point) => ({ lat: point.lat, lng: point.lng })));
    if (!result.ok) return { ok: false, code: result.code };
    if (result.legs.length !== chunk.length - 1) return { ok: false, code: "leg_count_mismatch" };
    for (let index = 0; index < result.legs.length; index++) {
      const leg = result.legs[index]!;
      const meters = roundNonNegative(leg.distance);
      const seconds = roundNonNegative(leg.duration);
      if (meters == null || seconds == null) return { ok: false, code: "invalid_leg" };
      raw.push({
        meters,
        seconds,
        fromStopId: chunk[index]!.stopId,
        toStopId: chunk[index + 1]!.stopId,
      });
    }
  }

  const flags = emptyFlags(stops, raw.length);
  const legs: LegWrite[] = raw.map((leg, index) => ({
    routeKind,
    legIndex: index,
    fromStopId: leg.fromStopId,
    toStopId: leg.toStopId,
    meters: leg.meters,
    seconds: leg.seconds,
    isEmptyLeg: flags[index] ?? false,
  }));
  const meters = legs.reduce((sum, leg) => sum + leg.meters, 0);
  return { ok: true, meters, legs };
}
