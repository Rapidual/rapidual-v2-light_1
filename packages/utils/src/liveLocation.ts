import type { DriverLocationPayload } from "@rapidual/shared";

interface Point { lat: number; lng: number }

interface MaybePoint { lat: number | null; lng: number | null }

/** The laundry stop a driver has started and not finished. Retail stops carry no laundry order. */
export interface NextStop extends MaybePoint { orderId: string }

interface OpenStop extends MaybePoint { kind: string; stopStatus?: string; orderId?: string }

/** Only a stop the driver has started. */
export function headingTo(stops: readonly OpenStop[]): NextStop | null {
  const stop = stops.find((s) => s.stopStatus === "enroute" && (s.kind === "laundry_pickup" || s.kind === "laundry_return") && s.orderId);
  return stop?.orderId ? { orderId: stop.orderId, lat: stop.lat, lng: stop.lng } : null;
}

/**
 * What the driver app broadcasts. Null without a GPS fix: no position is better than a made-up one.
 * No minutes. Those come from the routing engine's drive times, never from a straight line.
 */
export function driverLocationPayload(fix: Point | null, next: NextStop | null): DriverLocationPayload | null {
  if (!fix) return null;
  return {
    lat: fix.lat,
    lng: fix.lng,
    gps: true,
    nextOrderId: next?.orderId ?? null,
  };
}

const inRange = (value: unknown, limit: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;

/**
 * A broadcast the customer app may show. Driver builds before `gps` existed
 * could send an invented position, so anything without it is dropped.
 */
export function readDriverLocation(payload: unknown): DriverLocationPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  if (p.gps !== true || !inRange(p.lat, 90) || !inRange(p.lng, 180)) return null;
  return { lat: p.lat, lng: p.lng, gps: true, nextOrderId: typeof p.nextOrderId === "string" ? p.nextOrderId : null };
}

/** A position older than this is not live. */
export const LOCATION_FRESH_MS = 2 * 60_000;
