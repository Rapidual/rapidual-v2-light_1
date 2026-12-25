import {
  MAPBOX_MATRIX_CALLS_PER_REQUEST,
  MAPBOX_MATRIX_MONTHLY_ELEMENT_CAP,
} from "./constants.ts";
import type { LatLng, TravelMatrix } from "./types.ts";

const TOKEN_QUERY = /access_token=[^&\s]+/gi;

export interface MatrixGuard {
  cache?: Map<string, TravelMatrix>;
  calls: { count: number };
  maxCalls: number;
  usedElements: number;
  monthlyElementCap: number;
  onMapboxCall?: (elements: number) => void | Promise<void>;
  onMapboxFailure?: (message: string) => void | Promise<void>;
  onCap?: (reason: "calls" | "monthly") => void | Promise<void>;
}

export function redactSecrets(text: string, token: string | null): string {
  let out = text.replace(TOKEN_QUERY, "access_token=[redacted]");
  if (token) out = out.split(token).join("[redacted]");
  return out;
}

function coord(point: LatLng): string {
  return `${point.lng.toFixed(6)},${point.lat.toFixed(6)}`;
}

/** Cache key from coordinates only. The token is never part of the key. */
export function matrixCacheKey(points: { lat: number; lng: number }[]): string {
  return points.map(coord).join(";");
}

export function matrixElements(pointCount: number): number {
  return pointCount * pointCount;
}

export function defaultMatrixGuard(): MatrixGuard {
  return {
    cache: new Map(),
    calls: { count: 0 },
    maxCalls: MAPBOX_MATRIX_CALLS_PER_REQUEST,
    usedElements: 0,
    monthlyElementCap: MAPBOX_MATRIX_MONTHLY_ELEMENT_CAP,
  };
}

function cachedFor(
  cache: Map<string, TravelMatrix> | undefined,
  points: { id: string; lat: number; lng: number }[],
): TravelMatrix | null {
  const hit = cache?.get(matrixCacheKey(points));
  if (!hit || hit.durationSec.length !== points.length || hit.distanceM.length !== points.length) return null;
  return {
    ids: points.map((point) => point.id),
    durationSec: hit.durationSec,
    distanceM: hit.distanceM,
    source: hit.source,
  };
}

/** Mapbox Matrix, driving. Token is a query param and is never returned. */
export async function fetchMatrix(
  points: { id: string; lat: number; lng: number }[],
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<TravelMatrix> {
  if (!token) throw new Error("MAPBOX_SERVER_TOKEN is not set");
  if (points.length < 2 || points.length > 25) throw new Error("Matrix coordinate count is out of range");
  const path = points.map(coord).join(";");
  const url = `https://api.mapbox.com/directions-matrix/v1/mapbox/driving/${path}?annotations=duration,distance&access_token=${encodeURIComponent(token)}`;
  const response = await fetchFn(url);
  const body = await response.json() as Record<string, unknown>;
  const code = typeof body.code === "string" ? body.code : "error";
  if (!response.ok || code !== "Ok") {
    const message = typeof body.message === "string" ? body.message : `Matrix HTTP ${response.status}`;
    throw new Error(redactSecrets(message, token));
  }
  const durations = body.durations as number[][] | undefined;
  const distances = body.distances as number[][] | undefined;
  if (!durations || !distances) throw new Error("Matrix response missing annotations");
  return {
    ids: points.map((point) => point.id),
    durationSec: durations,
    distanceM: distances,
    source: "mapbox",
  };
}

export async function matrixOrFallback(
  points: { id: string; lat: number; lng: number }[],
  token: string | null,
  fallback: (points: { id: string; lat: number; lng: number }[]) => TravelMatrix,
  fetchFn: typeof fetch = fetch,
  guard?: MatrixGuard,
): Promise<TravelMatrix> {
  if (!token || points.length < 2 || points.length > 25) return fallback(points);
  const cached = cachedFor(guard?.cache, points);
  if (cached) return cached;
  const elements = matrixElements(points.length);
  if (guard && guard.calls.count >= guard.maxCalls) {
    await guard.onCap?.("calls");
    return fallback(points);
  }
  if (guard && guard.usedElements + elements > guard.monthlyElementCap) {
    await guard.onCap?.("monthly");
    return fallback(points);
  }
  try {
    const matrix = await fetchMatrix(points, token, fetchFn);
    if (guard) {
      guard.calls.count += 1;
      guard.usedElements += elements;
      guard.cache?.set(matrixCacheKey(points), matrix);
      await guard.onMapboxCall?.(elements);
    }
    return matrix;
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : "Matrix request failed", token);
    await guard?.onMapboxFailure?.(message);
    return fallback(points);
  }
}
