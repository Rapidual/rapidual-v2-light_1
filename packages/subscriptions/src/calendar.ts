import {
  PICKUP_WINDOWS,
  addDays,
  isServiceWeekday,
  pacificCivil,
  pacificDate,
  weekdayOf,
} from "@rapidual/shared";
import { DEFAULT_CLOSED_DATES, SKIP_CUTOFF_HOUR, type PickupWindowId } from "./types.ts";

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(value: string): boolean {
  if (!DAY.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const utc = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1));
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === (month ?? 1) - 1 && utc.getUTCDate() === day;
}

export function closedDateSet(extra: readonly string[] = []): Set<string> {
  return new Set([...DEFAULT_CLOSED_DATES, ...extra.filter(isIsoDate)]);
}

export function isClosedDate(isoDate: string, closed: ReadonlySet<string> = closedDateSet()): boolean {
  return closed.has(isoDate);
}

/** Monday–Friday, not Christmas Day, not New Year's Day, and not another closed date. */
export function isPickupDay(isoDate: string, closed: ReadonlySet<string> = closedDateSet()): boolean {
  if (!isIsoDate(isoDate)) return false;
  return isServiceWeekday(weekdayOf(isoDate)) && !isClosedDate(isoDate, closed);
}

/** First driving day on or after a date. Null when the date is unreadable. */
export function pickupDayOnOrAfter(isoDate: string, closed: ReadonlySet<string> = closedDateSet()): string | null {
  if (!isIsoDate(isoDate)) return null;
  for (let days = 0; days <= 21; days += 1) {
    const date = addDays(isoDate, days);
    if (date && isPickupDay(date, closed)) return date;
  }
  return null;
}

/** First driving day strictly after a date. */
export function nextPickupDay(isoDate: string, closed: ReadonlySet<string> = closedDateSet()): string | null {
  const start = addDays(isoDate, 1);
  return start ? pickupDayOnOrAfter(start, closed) : null;
}

/**
 * When bags come back. Next driving day after pickup.
 * Friday pickups come back Monday. A closed Monday rolls to Tuesday.
 */
export function returnDateForPickup(pickupOn: string, closed: ReadonlySet<string> = closedDateSet()): string | null {
  return nextPickupDay(pickupOn, closed);
}

export function isPickupWindowId(value: unknown): value is PickupWindowId {
  return PICKUP_WINDOWS.some((window) => window.id === value);
}

export function windowStartHour(windowId: PickupWindowId): number {
  return PICKUP_WINDOWS.find((window) => window.id === windowId)?.startHour ?? 8;
}

/** Instant of a Pacific wall clock on a calendar day. */
export function pacificInstant(isoDate: string, hour: number, minute = 0): Date | null {
  if (!isIsoDate(isoDate) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const [year, month, day] = isoDate.split("-").map(Number);
  let utc = Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1, hour + 8, minute, 0);
  for (let i = 0; i < 6; i += 1) {
    const civil = pacificCivil(new Date(utc));
    const wanted = Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1, hour, minute, 0);
    const got = Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute, 0);
    const delta = wanted - got;
    if (delta === 0) return new Date(utc);
    utc += delta;
  }
  return new Date(utc);
}

/** Skip is allowed until 6 PM Pacific the calendar day before pickup. */
export function skipCutoffAt(pickupOn: string): Date | null {
  const dayBefore = addDays(pickupOn, -1);
  return dayBefore ? pacificInstant(dayBefore, SKIP_CUTOFF_HOUR, 0) : null;
}

export function canSkipPickup(pickupOn: string, now: Date = new Date()): boolean {
  const cutoff = skipCutoffAt(pickupOn);
  return cutoff != null && now.getTime() < cutoff.getTime();
}

export function todayPacific(now: Date = new Date()): string {
  return pacificDate(now);
}

export function weekdayAllowed(weekday: number): boolean {
  return isServiceWeekday(weekday);
}

/** Next date on or after `from` whose weekday matches, even when that day is closed. */
export function firstWeekdayOnOrAfter(from: string, weekday: number): string | null {
  if (!isIsoDate(from) || !weekdayAllowed(weekday)) return null;
  for (let days = 0; days <= 7; days += 1) {
    const date = addDays(from, days);
    if (!date) return null;
    if (weekdayOf(date) === weekday) return date;
  }
  return null;
}

/** Next date on or after `from` whose weekday matches, then rolled onto a driving day. */
export function nextWeekdayOnOrAfter(
  from: string,
  weekday: number,
  closed: ReadonlySet<string> = closedDateSet(),
): string | null {
  const intended = firstWeekdayOnOrAfter(from, weekday);
  return intended ? pickupDayOnOrAfter(intended, closed) : null;
}

export function addCadence(isoDate: string, cadence: "weekly" | "biweekly"): string {
  return addDays(isoDate, cadence === "biweekly" ? 14 : 7);
}

export function daysBetween(start: string, end: string): number {
  if (!isIsoDate(start) || !isIsoDate(end)) return Number.NaN;
  const a = Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1, Number(start.slice(8, 10)));
  const b = Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)) - 1, Number(end.slice(8, 10)));
  return Math.round((b - a) / 86_400_000);
}
