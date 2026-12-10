import type { DirectionsResult, LonLat } from "./types.ts";
import { MAX_COORDINATES } from "./logic.ts";

const TOKEN_QUERY = /access_token=[^&\s]+/gi;

export function redactSecrets(text: string, token: string | null): string {
  let out = text.replace(TOKEN_QUERY, "access_token=[redacted]");
  if (token) out = out.split(token).join("[redacted]");
  return out;
}

function formatCoord(value: number): string {
  return value.toFixed(6);
}

/**
 * One Mapbox Directions request. The token is a query parameter and is never
 * written to a log or to the returned error string.
 */
export async function requestDirections(
  coordinates: readonly LonLat[],
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<DirectionsResult> {
  if (!token) return { ok: false, code: "error", message: "Directions is not configured" };
  if (coordinates.length < 2 || coordinates.length > MAX_COORDINATES) {
    return { ok: false, code: "error", message: "Directions coordinate count is out of range" };
  }
  const path = coordinates.map((point) => `${formatCoord(point.lng)},${formatCoord(point.lat)}`).join(";");
  const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${path}?overview=false&geometries=geojson&access_token=${encodeURIComponent(token)}`;
  let response: Response;
  try {
    response = await fetchFn(url);
  } catch {
    return { ok: false, code: "error", message: "Directions request failed" };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, code: "error", message: `Directions HTTP ${response.status}` };
  }
  const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const code = typeof record.code === "string" ? record.code : "error";
  if (!response.ok || code !== "Ok") {
    const message = typeof record.message === "string" ? record.message : `Directions HTTP ${response.status}`;
    return { ok: false, code, message: redactSecrets(message, token) };
  }
  const routes = Array.isArray(record.routes) ? record.routes : [];
  const route = routes[0] && typeof routes[0] === "object" ? routes[0] as Record<string, unknown> : null;
  const legsRaw = route && Array.isArray(route.legs) ? route.legs : null;
  if (!legsRaw) return { ok: false, code: "error", message: "Directions response has no legs" };
  const legs: { distance: number; duration: number }[] = [];
  for (const leg of legsRaw) {
    if (!leg || typeof leg !== "object") return { ok: false, code: "error", message: "Directions leg is malformed" };
    const distance = (leg as Record<string, unknown>).distance;
    const duration = (leg as Record<string, unknown>).duration;
    if (typeof distance !== "number" || typeof duration !== "number") {
      return { ok: false, code: "error", message: "Directions leg is malformed" };
    }
    legs.push({ distance, duration });
  }
  return { ok: true, legs };
}
