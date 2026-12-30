import type MapboxLibrary from "@rnmapbox/maps";
import { env } from "@/lib/env";

/**
 * Every map starts here: Mapbox's own usage reports off, then our key.
 * Unless an app says no, Mapbox sends itself how the map is used, and where the phone is when the app may know.
 * Our privacy page and Apple's privacy answers say nobody gets that.
 */
export function startMapbox(Mapbox: typeof MapboxLibrary): void {
  if (typeof Mapbox.setTelemetryEnabled === "function") Mapbox.setTelemetryEnabled(false);
  // Without the library this throws, and the page draws its plain map instead.
  void Promise.resolve(Mapbox.setAccessToken(env.mapboxToken)).catch(() => undefined);
}
