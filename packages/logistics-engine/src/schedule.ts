import { milesBetween } from "@rapidual/utils";
import { isRoutableCoordinate } from "./invariants";
import type { LatLng, RouteViolation, SequenceStop } from "./types";

/**
 * Assumption, approved for build 7: minutes the driver spends at a stop.
 * Replace this with the measured median from driver stop timestamps after the
 * first week of real runs. Callers can override with serviceMinutesPerStop.
 */
export const ASSUMED_SERVICE_MINUTES_PER_STOP = 4;

/**
 * Assumption: speed for turning haversine miles into minutes.
 * Mapbox Matrix can replace travelMinutes later; tests stay on haversine.
 */
export const ASSUMED_TRAVEL_SPEED_MPH = 18;

export function parseClock(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) return undefined;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute > 59 || hour > 23) return undefined;
  const meridiem = match[3]?.toUpperCase();
  if (meridiem === "PM" && hour < 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;
  if (hour > 23) return undefined;
  return hour * 60 + minute;
}

export function hasTimeWindow(stop: SequenceStop): boolean {
  return parseClock(stop.windowStart) != null || parseClock(stop.windowEnd) != null;
}

/** Completed and in-progress stops are not moved. */
export function isLockedStop(status: string | null | undefined): boolean {
  return status === "done" || status === "completed" || status === "active" || status === "enroute" || status === "in_progress";
}

/**
 * When the caller does not pass a clock, start at the earliest booked window
 * so an omitted departure is not treated as midnight.
 */
export function assumedDepartureMinute(stops: SequenceStop[], given?: number): number {
  if (given != null && Number.isFinite(given)) return given;
  let earliest = Infinity;
  for (const stop of stops) {
    const start = parseClock(stop.windowStart);
    if (start != null && start < earliest) earliest = start;
  }
  return earliest === Infinity ? 0 : earliest;
}

export function travelMinutes(from: LatLng, to: LatLng, speedMph: number): number {
  const speed = speedMph > 0 ? speedMph : ASSUMED_TRAVEL_SPEED_MPH;
  return (milesBetween(from, to) / speed) * 60;
}

export interface ScheduleAssessment {
  totalLateness: number;
  waitMinutes: number;
  /** Clock minute when the last stop in `order` is finished. */
  finishMinute: number;
  violations: RouteViolation[];
}

/**
 * Haversine travel, then wait if early. Unroutable stops, and ids in
 * `holdIds`, add service only, never miles. An empty `holdIds` matches
 * the previous clock.
 */
export function assessSchedule(
  order: SequenceStop[],
  start: LatLng | null,
  departAt: number,
  serviceMinutes: number,
  speedMph: number,
  holdIds?: ReadonlySet<string>,
): ScheduleAssessment {
  let pos = start;
  let time = departAt;
  let waitMinutes = 0;
  let totalLateness = 0;
  const violations: RouteViolation[] = [];
  for (const stop of order) {
    const routable = !holdIds?.has(stop.id) && isRoutableCoordinate(stop.lat, stop.lng, stop.coordSource);
    const travel = pos && routable ? travelMinutes(pos, { lat: stop.lat as number, lng: stop.lng as number }, speedMph) : 0;
    const arrival = time + travel;
    const open = parseClock(stop.windowStart);
    const close = parseClock(stop.windowEnd);
    const lateness = close != null && arrival > close ? Math.round(arrival - close) : 0;
    const serviceStart = open != null && arrival < open ? open : arrival;
    if (serviceStart > arrival) waitMinutes += serviceStart - arrival;
    if (lateness > 0) {
      totalLateness += lateness;
      violations.push({
        code: "window",
        stopId: stop.id,
        latenessMinutes: lateness,
        message: `Stop ${stop.id} is ${lateness} min after its window`,
      });
    }
    time = serviceStart + serviceMinutes;
    if (routable) pos = { lat: stop.lat as number, lng: stop.lng as number };
  }
  return { totalLateness, waitMinutes, finishMinute: time, violations };
}
