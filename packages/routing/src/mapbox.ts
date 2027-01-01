import {
  MAPBOX_CIRCUIT_TRIP_AFTER,
  MAPBOX_MATRIX_CALLS_PER_REQUEST,
  MAPBOX_MATRIX_MONTHLY_ELEMENT_CAP,
  MAPBOX_MATRIX_TIMEOUT_MS,
} from "./constants.ts";
import type { LatLng, TravelMatrix } from "./types.ts";

const TOKEN_QUERY = /access_token=[^&\s]+/gi;

export type MapboxDegradeReason = "slow" | "rate_limited" | "unavailable";

export interface MapboxResilience {
  /** When false, Matrix calls keep the original unbounded fetch and failure path. */
  enabled: boolean;
  timeoutMs?: number;
}

export interface MatrixGuard {
  cache?: Map<string, TravelMatrix>;
  calls: { count: number };
  maxCalls: number;
  usedElements: number;
  monthlyElementCap: number;
  onMapboxCall?: (elements: number) => void | Promise<void>;
  onMapboxFailure?: (message: string) => void | Promise<void>;
  onCap?: (reason: "calls" | "monthly") => void | Promise<void>;
  /** Live timeout, 429, and circuit. Absent or enabled false leaves the current path. */
  resilience?: MapboxResilience;
  consecutiveFailures?: { count: number };
  circuitOpen?: { value: boolean };
  circuitTripAfter?: number;
}

export class MapboxCallError extends Error {
  readonly reason: MapboxDegradeReason;
  constructor(reason: MapboxDegradeReason, message: string) {
    super(message);
    this.name = "MapboxCallError";
    this.reason = reason;
  }
}

/** Live timeout and circuit stay off unless the env value is 1 or true. */
export function mapboxFallbackSwitchOn(value: string | null | undefined): boolean {
  const normalized = (value ?? "").trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}

export function defaultMapboxResilience(enabled: boolean): MapboxResilience {
  return { enabled, timeoutMs: MAPBOX_MATRIX_TIMEOUT_MS };
}

export function classifyMapboxHttp(status: number): MapboxDegradeReason | null {
  if (status === 429) return "rate_limited";
  if (status === 408 || status >= 500) return "unavailable";
  return null;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new MapboxCallError("slow", message));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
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
  options?: { timeoutMs?: number; classify?: boolean },
): Promise<TravelMatrix> {
  if (!token) throw new Error("MAPBOX_SERVER_TOKEN is not set");
  if (points.length < 2 || points.length > 25) throw new Error("Matrix coordinate count is out of range");
  const path = points.map(coord).join(";");
  const url = `https://api.mapbox.com/directions-matrix/v1/mapbox/driving/${path}?annotations=duration,distance&access_token=${encodeURIComponent(token)}`;
  const classify = options?.classify === true;
  const timeoutMs = options?.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 0;
  let response: Response;
  try {
    const pending = fetchFn(url);
    response = timeoutMs > 0
      ? await withTimeout(pending, timeoutMs, "Mapbox Matrix timed out")
      : await pending;
  } catch (error) {
    if (error instanceof MapboxCallError) throw error;
    const message = redactSecrets(error instanceof Error ? error.message : "Matrix request failed", token);
    if (classify) throw new MapboxCallError("unavailable", message);
    throw error instanceof Error ? error : new Error(message);
  }
  if (classify) {
    const reason = classifyMapboxHttp(response.status);
    if (reason) {
      throw new MapboxCallError(reason, reason === "rate_limited" ? "Mapbox Matrix rate limited" : `Matrix HTTP ${response.status}`);
    }
  }
  let body: Record<string, unknown>;
  try {
    body = await response.json() as Record<string, unknown>;
  } catch (error) {
    if (classify) throw new MapboxCallError("unavailable", `Matrix HTTP ${response.status}`);
    throw error;
  }
  const code = typeof body.code === "string" ? body.code : "error";
  if (!response.ok || code !== "Ok") {
    const message = typeof body.message === "string" ? body.message : `Matrix HTTP ${response.status}`;
    const safe = redactSecrets(message, token);
    if (classify) {
      const reason = classifyMapboxHttp(response.status) ?? (response.status === 429 ? "rate_limited" : "unavailable");
      throw new MapboxCallError(reason, safe);
    }
    throw new Error(safe);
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
  const resilienceOn = guard?.resilience?.enabled === true;
  if (resilienceOn && guard?.circuitOpen?.value) {
    return fallback(points);
  }
  try {
    const matrix = await fetchMatrix(points, token, fetchFn, resilienceOn
      ? { timeoutMs: guard?.resilience?.timeoutMs ?? MAPBOX_MATRIX_TIMEOUT_MS, classify: true }
      : undefined);
    if (guard) {
      guard.calls.count += 1;
      guard.usedElements += elements;
      guard.cache?.set(matrixCacheKey(points), matrix);
      if (guard.consecutiveFailures) guard.consecutiveFailures.count = 0;
      await guard.onMapboxCall?.(elements);
    }
    return matrix;
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : "Matrix request failed", token);
    if (resilienceOn && guard) {
      if (guard.consecutiveFailures) guard.consecutiveFailures.count += 1;
      const tripAfter = guard.circuitTripAfter ?? MAPBOX_CIRCUIT_TRIP_AFTER;
      const rateLimited = error instanceof MapboxCallError && error.reason === "rate_limited";
      if (guard.circuitOpen && (rateLimited || (guard.consecutiveFailures?.count ?? 0) >= tripAfter)) {
        guard.circuitOpen.value = true;
      }
    }
    await guard?.onMapboxFailure?.(message);
    return fallback(points);
  }
}
