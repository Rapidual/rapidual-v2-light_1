import "react-native-url-polyfill/auto";
import {
  geocodeResultFromFailure,
  geocodeResultFromHttp,
  type GeocodeResult,
} from "@rapidual/utils";
import { env } from "./env";

/** Search bias only. Never stored as a customer address. */
const ORANGE_COUNTY_BBOX = "-118.15,33.40,-117.40,33.95";
const ORANGE_COUNTY_PROXIMITY = "-117.85,33.66";

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/** Forward-geocode a typed street address. Failures carry no coordinates. */
export async function forwardGeocode(query: string, signal: AbortSignal): Promise<GeocodeResult> {
  if (!env.mapboxToken) return { ok: false, reason: "unavailable" };
  const url = new URL("https://api.mapbox.com/search/geocode/v6/forward");
  url.searchParams.set("q", query);
  url.searchParams.set("access_token", env.mapboxToken);
  url.searchParams.set("country", "us");
  url.searchParams.set("types", "address");
  url.searchParams.set("limit", "5");
  url.searchParams.set("language", "en");
  url.searchParams.set("bbox", ORANGE_COUNTY_BBOX);
  url.searchParams.set("proximity", ORANGE_COUNTY_PROXIMITY);

  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 8000);
  const onAbort = () => timeout.abort();
  signal.addEventListener("abort", onAbort);

  try {
    const response = await fetch(url, { signal: timeout.signal });
    if (!response.ok) {
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      return geocodeResultFromHttp(response.status, body);
    }
    try {
      return geocodeResultFromHttp(response.status, await response.json());
    } catch {
      return geocodeResultFromFailure("malformed");
    }
  } catch (error) {
    if (signal.aborted && isAbort(error)) throw error;
    if (isAbort(error)) return geocodeResultFromFailure("timeout");
    return geocodeResultFromFailure("network");
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}
