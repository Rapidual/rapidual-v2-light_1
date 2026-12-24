import { normalizeZip } from "./zip.ts";

export const PIN_DRIFT_WARN_METERS = 150;

export interface GeocodeCandidate {
  lat: number;
  lng: number;
  zip: string;
  line1: string;
  city: string;
  state: string;
  fullAddress: string;
  mapboxId: string | null;
}

export type GeocodeResult =
  | ({ ok: true } & GeocodeCandidate)
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "ambiguous"; candidates: GeocodeCandidate[] }
  | { ok: false; reason: "unavailable" };

const PO_BOX = /\b(?:p\.?\s*o\.?|post\s+office)\s*box\b/i;

export function isPoBox(line: string): boolean {
  return PO_BOX.test(line);
}

export function metersBetween(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const radius = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return radius * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pinIsFar(
  geocoded: { lat: number; lng: number },
  pin: { lat: number; lng: number },
  limitMeters = PIN_DRIFT_WARN_METERS,
): boolean {
  return metersBetween(geocoded, pin) > limitMeters;
}

export function nudgePin(
  point: { lat: number; lng: number },
  direction: "north" | "south" | "east" | "west",
  meters = 20,
): { lat: number; lng: number } {
  const dLat = meters / 111_320;
  const cosine = Math.cos((point.lat * Math.PI) / 180);
  const dLng = meters / (111_320 * Math.max(0.2, Math.abs(cosine)));
  if (direction === "north") return { lat: point.lat + dLat, lng: point.lng };
  if (direction === "south") return { lat: point.lat - dLat, lng: point.lng };
  if (direction === "east") return { lat: point.lat, lng: point.lng + dLng };
  return { lat: point.lat, lng: point.lng - dLng };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stateCode(raw: string | null): string {
  if (!raw) return "";
  if (raw.includes("-")) return raw.split("-").pop() ?? "";
  if (raw.length === 2) return raw.toUpperCase();
  if (raw.toLowerCase() === "california") return "CA";
  return "";
}

function acceptLine(line1: string, full: string): boolean {
  if (!/^\d/.test(line1)) return false;
  if (isPoBox(line1) || isPoBox(full)) return false;
  return true;
}

function candidate(input: {
  lat: number;
  lng: number;
  zip: string | null;
  line1: string;
  city: string;
  state: string;
  fullAddress: string;
  mapboxId: string | null;
}): GeocodeCandidate | null {
  if (input.lat === 0 && input.lng === 0) return null;
  if (!input.zip) return null;
  if (!acceptLine(input.line1, input.fullAddress)) return null;
  return {
    lat: input.lat,
    lng: input.lng,
    zip: input.zip,
    line1: input.line1,
    city: input.city,
    state: input.state,
    fullAddress: input.fullAddress || input.line1,
    mapboxId: input.mapboxId,
  };
}

function fromV5(feature: Record<string, unknown>): GeocodeCandidate | null {
  const placeType = Array.isArray(feature.place_type)
    ? feature.place_type.filter((item): item is string => typeof item === "string")
    : [];
  if (!placeType.includes("address")) return null;
  const center = Array.isArray(feature.center) ? feature.center : null;
  const lng = finite(center?.[0]);
  const lat = finite(center?.[1]);
  if (lat == null || lng == null) return null;
  let zip: string | null = null;
  let city = "";
  let state = "";
  const context = Array.isArray(feature.context) ? feature.context : [];
  for (const item of context) {
    if (!isRecord(item)) continue;
    const id = str(item.id) ?? "";
    const text = str(item.text) ?? "";
    if (id.startsWith("postcode")) zip = normalizeZip(text);
    else if (id.startsWith("place")) city = text;
    else if (id.startsWith("region")) state = stateCode(str(item.short_code) ?? text);
  }
  const number = str(feature.address) ?? "";
  const street = str(feature.text) ?? "";
  const line1 = `${number} ${street}`.trim();
  const full = str(feature.place_name) ?? line1;
  return candidate({
    lat,
    lng,
    zip,
    line1,
    city,
    state,
    fullAddress: full,
    mapboxId: str(feature.id),
  });
}

function fromV6(feature: Record<string, unknown>): GeocodeCandidate | null {
  const props = isRecord(feature.properties) ? feature.properties : null;
  if (!props) return null;
  const featureType = str(props.feature_type);
  if (featureType && featureType !== "address") return null;
  const coords = isRecord(props.coordinates) ? props.coordinates : null;
  const geometry = isRecord(feature.geometry) ? feature.geometry : null;
  const pair = Array.isArray(geometry?.coordinates) ? geometry.coordinates : null;
  const lng = finite(coords?.longitude) ?? finite(pair?.[0]);
  const lat = finite(coords?.latitude) ?? finite(pair?.[1]);
  if (lat == null || lng == null) return null;
  const context = isRecord(props.context) ? props.context : null;
  const postcode = context && isRecord(context.postcode) ? context.postcode : null;
  const place = context && isRecord(context.place) ? context.place : null;
  const region = context && isRecord(context.region) ? context.region : null;
  const address = context && isRecord(context.address) ? context.address : null;
  const number = str(address?.address_number) ?? "";
  const street = str(address?.street_name) ?? "";
  const named = str(props.name) ?? "";
  const line1 = number && street ? `${number} ${street}` : named;
  const city = str(place?.name) ?? "";
  const state = stateCode(str(region?.region_code) ?? str(region?.name));
  const full = str(props.full_address) ?? str(props.place_formatted) ?? line1;
  return candidate({
    lat,
    lng,
    zip: normalizeZip(str(postcode?.name)),
    line1,
    city,
    state,
    fullAddress: full,
    mapboxId: str(props.mapbox_id),
  });
}

function parseFeature(feature: unknown): GeocodeCandidate | null {
  if (!isRecord(feature)) return null;
  if (isRecord(feature.properties)) return fromV6(feature);
  return fromV5(feature);
}

/** Parse a Mapbox Geocoding or Search Box feature collection. Never invents coordinates. */
export function parseGeocodeBody(body: unknown): GeocodeResult {
  if (!isRecord(body)) return { ok: false, reason: "not_found" };
  const list = Array.isArray(body.features)
    ? body.features
    : Array.isArray(body.suggestions)
      ? body.suggestions
      : [];
  if (list.length === 0) return { ok: false, reason: "not_found" };
  const found: GeocodeCandidate[] = [];
  for (const feature of list) {
    const parsed = parseFeature(feature);
    if (parsed) found.push(parsed);
  }
  if (found.length === 0) return { ok: false, reason: "not_found" };
  if (found.length > 1) return { ok: false, reason: "ambiguous", candidates: found };
  const only = found[0];
  if (!only) return { ok: false, reason: "not_found" };
  return { ok: true, ...only };
}

/** HTTP failures never become a coordinate, including a body that contains 0,0. */
export function geocodeResultFromHttp(status: number, body: unknown): GeocodeResult {
  if (status === 429 || status === 408 || status === 401 || status === 403 || status >= 500 || status < 200) {
    return { ok: false, reason: "unavailable" };
  }
  return parseGeocodeBody(body);
}

export function geocodeResultFromFailure(kind: "timeout" | "network" | "malformed"): GeocodeResult {
  if (kind === "malformed") return { ok: false, reason: "not_found" };
  return { ok: false, reason: "unavailable" };
}
