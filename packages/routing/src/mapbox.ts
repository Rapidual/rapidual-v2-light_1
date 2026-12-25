import type { LatLng, TravelMatrix } from "./types.ts";

const TOKEN_QUERY = /access_token=[^&\s]+/gi;

export function redactSecrets(text: string, token: string | null): string {
  let out = text.replace(TOKEN_QUERY, "access_token=[redacted]");
  if (token) out = out.split(token).join("[redacted]");
  return out;
}

function coord(point: LatLng): string {
  return `${point.lng.toFixed(6)},${point.lat.toFixed(6)}`;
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
): Promise<TravelMatrix> {
  if (!token || points.length < 2 || points.length > 25) return fallback(points);
  try {
    return await fetchMatrix(points, token, fetchFn);
  } catch {
    return fallback(points);
  }
}
