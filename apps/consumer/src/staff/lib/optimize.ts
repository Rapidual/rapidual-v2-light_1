import { isRoutableCoordinate, optimizeManifest, type OptimizedRoute, type SequenceStop } from "@rapidual/logistics-engine";
import type { DriverManifest, ManifestStop } from "@rapidual/shared";
import { isRetailKind } from "@rapidual/utils";
import { ocClockMinutes } from "@/staff/lib/ocDate";
import { driverServiceArea } from "@/staff/lib/serviceArea";

const UNKEYED_RETAIL_ORDER = "retail-order-missing";

function isRetailLeg(stop: ManifestStop): boolean {
  return stop.kind === "retail_store_pickup" || stop.kind === "retail_dropoff";
}

/**
 * Retail legs share one order key. A leg with no order id uses one fallback
 * so a pickup and its drop-off stay one order instead of being split.
 */
export function retailOrderKey(stop: ManifestStop): string | undefined {
  if (!isRetailLeg(stop)) return undefined;
  return stop.orderId && stop.orderId.length > 0 ? stop.orderId : UNKEYED_RETAIL_ORDER;
}

function toSequence(stops: ManifestStop[]): SequenceStop[] {
  return stops.map((s) => ({
    id: s.id,
    kind: s.kind,
    lat: s.lat,
    lng: s.lng,
    units: isRetailKind(s.kind) ? s.parcelCount ?? 1 : s.bagCount ?? 1,
    retailOrderId: retailOrderKey(s),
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
