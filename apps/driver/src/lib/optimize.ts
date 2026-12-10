import { optimizeManifest, type OptimizedRoute, type SequenceStop } from "@rapidual/logistics-engine";
import type { DriverManifest, ManifestStop } from "@rapidual/shared";
import { isRetailKind } from "@rapidual/utils";
import { hasCoords } from "@/lib/coords";

const VEHICLE_CAPACITY = 24;

function toSequence(stops: ManifestStop[]): SequenceStop[] | null {
  const sequenced: SequenceStop[] = [];
  for (const stop of stops) {
    if (!hasCoords(stop)) return null;
    sequenced.push({
      id: stop.id,
      kind: stop.kind,
      lat: stop.lat,
      lng: stop.lng,
      units: isRetailKind(stop.kind) ? stop.parcelCount ?? 1 : stop.bagCount ?? 1,
    });
  }
  return sequenced;
}

/**
 * Optimize the whole day from the real WashHQ depot.
 * Returns null when the depot or any stop has no coordinates, so miles are not invented.
 */
export function planFullDay(m: DriverManifest, depot: { lat: number; lng: number } | null): OptimizedRoute | null {
  if (!depot) return null;
  const stops = toSequence(m.stops);
  if (!stops) return null;
  return optimizeManifest({ depot, stops, vehicleCapacity: VEHICLE_CAPACITY });
}

/** Optimize the remaining stops from the driver's current GPS fix. */
export function planRemaining(m: DriverManifest, from: { lat: number; lng: number } | null): OptimizedRoute | null {
  if (!from) return null;
  const stops = toSequence(m.stops.filter((s) => s.status !== "done"));
  if (!stops) return null;
  return optimizeManifest({ depot: from, stops, vehicleCapacity: VEHICLE_CAPACITY });
}
