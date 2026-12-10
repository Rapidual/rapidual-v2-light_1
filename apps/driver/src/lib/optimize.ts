import { isRoutableCoordinate, optimizeManifest, type OptimizedRoute, type SequenceStop } from "@rapidual/logistics-engine";
import type { DriverManifest, ManifestStop } from "@rapidual/shared";
import { isRetailKind } from "@rapidual/utils";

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

function usableDepot(depot: { lat: number; lng: number } | null | undefined): { lat: number; lng: number } | null {
  return depot && isRoutableCoordinate(depot.lat, depot.lng) ? depot : null;
}

/**
 * Order the whole day. Pass the real WashHQ point when the server has one.
 * A missing depot does not fall back to a mock coordinate.
 */
export function planFullDay(m: DriverManifest, depot?: { lat: number; lng: number } | null): OptimizedRoute {
  return optimizeManifest({
    depot: usableDepot(depot),
    stops: toSequence(m.stops),
    capacity: VEHICLE_CAPACITY,
  });
}

/** Optimize the remaining stops from the driver's current GPS fix. */
export function planRemaining(m: DriverManifest, from: { lat: number; lng: number } | null): OptimizedRoute {
  const remaining = m.stops.filter((s) => s.status !== "done");
  return optimizeManifest({
    depot: usableDepot(from),
    stops: toSequence(remaining),
    capacity: VEHICLE_CAPACITY,
  });
}
