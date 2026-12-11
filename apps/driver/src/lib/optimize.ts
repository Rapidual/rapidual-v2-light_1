import { isRoutableCoordinate, optimizeManifest, type OptimizedRoute, type SequenceStop } from "@rapidual/logistics-engine";
import type { DriverManifest, ManifestStop } from "@rapidual/shared";
import { isRetailKind } from "@rapidual/utils";
import { ocClockMinutes } from "@/lib/ocDate";
import { driverServiceArea } from "@/lib/serviceArea";

function toSequence(stops: ManifestStop[]): SequenceStop[] {
  return stops.map((s) => ({
    id: s.id,
    kind: s.kind,
    lat: s.lat,
    lng: s.lng,
    units: isRetailKind(s.kind) ? s.parcelCount ?? 1 : s.bagCount ?? 1,
    // Retail stops carry the retail order on `orderId` (see project.toStop).
    retailOrderId: s.kind === "retail_store_pickup" || s.kind === "retail_dropoff" ? s.orderId : undefined,
    coordSource: s.coordSource,
    windowStart: s.windowStart,
    windowEnd: s.windowEnd,
    status: s.status === "done" || s.stopStatus === "completed" ? "done" : s.status === "active" || s.stopStatus === "enroute" ? "active" : s.status,
  }));
}

function clockMinutes(now = new Date()): number {
  return ocClockMinutes(now);
}

function usableDepot(depot: { lat: number; lng: number } | null | undefined): { lat: number; lng: number } | null {
  return depot && isRoutableCoordinate(depot.lat, depot.lng) ? depot : null;
}

/**
 * Order the whole day. Pass the real WashHQ point when the server has one.
 * A missing depot does not fall back to a mock coordinate.
 * Capacity comes from driver_vehicles in server dispatch, not from this app.
 */
export function planFullDay(
  m: DriverManifest,
  depot?: { lat: number; lng: number } | null,
  origin?: { lat: number; lng: number } | null,
): OptimizedRoute {
  return optimizeManifest({
    serviceArea: driverServiceArea(),
    depot: usableDepot(depot),
    origin: usableDepot(origin),
    departAtMinutes: clockMinutes(),
    stops: toSequence(m.stops),
  });
}

/**
 * Re-plan from the driver's fix. Completed and in-progress stops stay a locked prefix.
 * The fix is the start, not a stand-in depot.
 */
export function planRemaining(m: DriverManifest, from: { lat: number; lng: number } | null): OptimizedRoute {
  return optimizeManifest({
    serviceArea: driverServiceArea(),
    origin: usableDepot(from),
    departAtMinutes: clockMinutes(),
    stops: toSequence(m.stops),
  });
}
