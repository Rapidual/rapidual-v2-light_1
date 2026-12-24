import type { DriverLocationPayload } from "@rapidual/shared";
import { milesBetween } from "./index.ts";

interface Point { lat: number; lng: number }

/** Same average the route planner uses. */
const AVG_MPH = 18;
/** Streets are longer than a straight line. */
const ROAD_FACTOR = 1.3;

/** Rough driving time between two points. At least one minute. */
export function driveMinutes(from: Point, to: Point): number {
  return Math.max(1, Math.round(((milesBetween(from, to) * ROAD_FACTOR) / AVG_MPH) * 60));
}

interface MaybePoint { lat: number | null; lng: number | null }

/** The laundry stop a driver has started and not finished. Retail stops carry no laundry order. */
export interface NextStop extends MaybePoint { orderId: string }

interface OpenStop extends MaybePoint { kind: string; stopStatus?: string; orderId?: string }

/** Only a stop the driver has started. A stop that is merely next has no arrival time yet. */
export function headingTo(stops: readonly OpenStop[]): NextStop | null {
  const stop = stops.find((s) => s.stopStatus === "enroute" && (s.kind === "laundry_pickup" || s.kind === "laundry_return") && s.orderId);
  return stop?.orderId ? { orderId: stop.orderId, lat: stop.lat, lng: stop.lng } : null;
}

/** Null for a stop without real coordinates. A 0,0 pin would read as thousands of miles away. */
function minutesTo(fix: Point, { lat, lng }: MaybePoint): number | null {
  if (lat === null || lng === null || milesBetween(fix, { lat, lng }) >= 60) return null;
  return driveMinutes(fix, { lat, lng });
}

/** What the driver app broadcasts. Null without a GPS fix: no position is better than a made-up one. */
export function driverLocationPayload(fix: Point | null, next: NextStop | null): DriverLocationPayload | null {
  if (!fix) return null;
  return {
    lat: fix.lat,
    lng: fix.lng,
    gps: true,
    nextOrderId: next?.orderId ?? null,
    etaMinutes: next ? minutesTo(fix, next) : null,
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
  const eta = typeof p.etaMinutes === "number" && Number.isFinite(p.etaMinutes) && p.etaMinutes >= 1 ? Math.round(p.etaMinutes) : null;
  return { lat: p.lat, lng: p.lng, gps: true, nextOrderId: typeof p.nextOrderId === "string" ? p.nextOrderId : null, etaMinutes: eta };
}

/** A position older than this is not live. */
export const LOCATION_FRESH_MS = 2 * 60_000;
