import type { StopKind } from "@rapidual/shared";
import { isInsideServiceArea, isRoutableCoordinate } from "@rapidual/logistics-engine";
import { driverServiceArea } from "@/staff/lib/serviceArea";

export interface LatLng { lat: number; lng: number }

/**
 * Same box `planFullDay` passes to the optimizer (`driverServiceArea`).
 * Null, NaN, 0,0, legacy_default, and a point outside that box have no pin.
 * The signature stays one argument so `stops.filter(hasCoords)` does not
 * treat the array index as a service area.
 */
export function hasCoords<T extends { lat: number | null; lng: number | null; coordSource?: string | null }>(
  point: T,
): point is T & LatLng {
  if (!isRoutableCoordinate(point.lat, point.lng, point.coordSource)) return false;
  return isInsideServiceArea(point.lat as number, point.lng as number, driverServiceArea());
}

/** A GPS fix the fallback map may use for its bounds and its driver pin. */
export function usableFix(
  point: { lat: number; lng: number } | null | undefined,
): point is LatLng {
  if (!point || !isRoutableCoordinate(point.lat, point.lng)) return false;
  return isInsideServiceArea(point.lat, point.lng, driverServiceArea());
}

/** Stop pins, plus the driver only when that fix is inside the same service area. */
export function mapFramePoints<T extends { lat: number | null; lng: number | null; coordSource?: string | null }>(
  stops: T[],
  driver: { lat: number; lng: number } | null | undefined,
): LatLng[] {
  const pins: LatLng[] = [];
  for (const stop of stops) {
    if (hasCoords(stop)) pins.push({ lat: stop.lat, lng: stop.lng });
  }
  if (usableFix(driver)) pins.push(driver);
  return pins;
}

/** Bounds of real points only. An empty list has no span. */
export function fitSpan(points: LatLng[]): { minLat: number; maxLat: number; minLng: number; maxLng: number } | null {
  if (points.length === 0) return null;
  return {
    minLat: Math.min(...points.map((p) => p.lat)),
    maxLat: Math.max(...points.map((p) => p.lat)),
    minLng: Math.min(...points.map((p) => p.lng)),
    maxLng: Math.max(...points.map((p) => p.lng)),
  };
}

export function makeProjector(points: LatLng[], width: number, height: number, pad = 22) {
  const span = fitSpan(points);
  let minLat = span?.minLat ?? 0;
  let maxLat = span?.maxLat ?? 1;
  let minLng = span?.minLng ?? 0;
  let maxLng = span?.maxLng ?? 1;
  if (maxLat - minLat < 1e-4) { minLat -= 0.01; maxLat += 0.01; }
  if (maxLng - minLng < 1e-4) { minLng -= 0.01; maxLng += 0.01; }
  const sx = (width - pad * 2) / (maxLng - minLng);
  const sy = (height - pad * 2) / (maxLat - minLat);
  return (p: LatLng) => ({ x: pad + (p.lng - minLng) * sx, y: pad + (maxLat - p.lat) * sy });
}

export const stopColor = (kind: StopKind) =>
  kind === "parcel" || kind === "retail_dropoff" || kind === "retail_store_pickup"
    ? "#85B7EB"
    : "#8FB3E8";
