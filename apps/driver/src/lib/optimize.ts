import { optimizeManifest, type OptimizedRoute, type SequenceStop } from "@rapidual/logistics-engine";
import type { DriverManifest, ManifestStop } from "@rapidual/shared";
import { isRetailKind } from "@rapidual/utils";
import { WASHHQ } from "@/mock/manifest";

/**
 * Explicit van config for this build. The logistics engine does not assume a capacity.
 * Bags, parcels, and combined units are the same number until the van is split by compartment.
 */
const VEHICLE_CAPACITY = { bags: 24, parcels: 24, units: 24 };

function toSequence(stops: ManifestStop[]): SequenceStop[] {
  return stops.map((s) => ({
    id: s.id,
    kind: s.kind,
    lat: s.lat,
    lng: s.lng,
    units: isRetailKind(s.kind) ? s.parcelCount ?? 1 : s.bagCount ?? 1,
    // Retail stops carry the retail order on `orderId` (see project.toStop).
    retailOrderId: s.kind === "retail_store_pickup" || s.kind === "retail_dropoff" ? s.orderId : undefined,
  }));
}

/** Optimize the whole day's route from WashHQ. */
export function planFullDay(m: DriverManifest): OptimizedRoute {
  // TODO: Replace mock WASHHQ with server-side depot config (separate work).
  return optimizeManifest({
    depot: { start: WASHHQ, end: WASHHQ },
    stops: toSequence(m.stops),
    capacity: VEHICLE_CAPACITY,
  });
}

/** Optimize the remaining (not-yet-done) stops from the driver's current position. */
export function planRemaining(m: DriverManifest, from: { lat: number; lng: number }): OptimizedRoute {
  const remaining = m.stops.filter((s) => s.status !== "done");
  return optimizeManifest({
    depot: { start: from, end: from },
    stops: toSequence(remaining),
    capacity: VEHICLE_CAPACITY,
  });
}
