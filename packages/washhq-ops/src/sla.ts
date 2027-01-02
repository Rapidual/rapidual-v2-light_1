/**
 * Turnaround SLA for WashHQ.
 *
 * Plant hours match laundry service: every day, all hours,
 * America/Los_Angeles. A return is due by 6 PM the next day.
 * A closed date from app_settings.closed_dates is skipped.
 */

export const PACIFIC = "America/Los_Angeles";
export const PLANT_OPEN_HOUR = 0;
export const PLANT_CLOSE_HOUR = 24;
export const SERVICE_WEEKDAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6];
/** Returns are due by this hour on the next driving day. */
export const RETURN_DUE_HOUR = 18;
export const DEFAULT_CLOSED_DATES: readonly string[] = ["2026-12-25", "2027-01-01"];
/** Warn when fewer than two plant hours remain before the due-back time. */
export const SLA_WARNING_PLANT_MINUTES = 120;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface CivilTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function pacificCivil(now: Date): CivilTime {
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: PACIFIC,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now)) {
    parts[part.type] = part.value;
  }
  const read = (key: string) => Number(parts[key]);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour") % 24,
    minute: read("minute"),
    second: read("second"),
  };
}

export function pacificDate(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: PACIFIC }).format(at);
}

export function addDays(day: string, days: number): string {
  const match = DAY.exec(day);
  if (!match) return "";
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days)).toISOString().slice(0, 10);
}

export function weekdayOf(day: string): number {
  const match = DAY.exec(day);
  return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay() : Number.NaN;
}

export function isServiceWeekday(weekday: number): boolean {
  return SERVICE_WEEKDAYS.includes(weekday);
}

export function isClosedDate(day: string, closed: readonly string[] = DEFAULT_CLOSED_DATES): boolean {
  return closed.includes(day);
}

export function isPlantDay(day: string, closed: readonly string[] = DEFAULT_CLOSED_DATES): boolean {
  return isServiceWeekday(weekdayOf(day)) && !isClosedDate(day, closed);
}

/** Instant for a Pacific civil time. Walks the offset so DST stays honest. */
export function pacificInstant(day: string, hour: number, minute = 0, second = 0): Date {
  const match = DAY.exec(day);
  if (!match) return new Date(Number.NaN);
  const guess = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hour + 8, minute, second);
  let at = new Date(guess);
  for (let i = 0; i < 4; i += 1) {
    const civil = pacificCivil(at);
    const wanted = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hour, minute, second);
    const got = Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute, civil.second);
    const delta = wanted - got;
    if (delta === 0) return at;
    at = new Date(at.getTime() + delta);
  }
  return at;
}

export function nextPlantDate(isoDate: string, closed: readonly string[] = DEFAULT_CLOSED_DATES): string | null {
  for (let days = 1; days <= 14; days += 1) {
    const date = addDays(isoDate, days);
    if (!date) return null;
    if (isPlantDay(date, closed)) return date;
  }
  return null;
}

/**
 * Bags picked up on a plant day are due back by 6 PM on the next plant day.
 * Friday returns Monday. A closed day is skipped the same way a weekend is.
 */
export function dueBackAt(pickupAt: Date | string, closed: readonly string[] = DEFAULT_CLOSED_DATES): Date {
  const pickup = typeof pickupAt === "string" ? new Date(pickupAt) : pickupAt;
  if (Number.isNaN(pickup.getTime())) return new Date(Number.NaN);
  const pickupDay = pacificDate(pickup);
  const dueDay = nextPlantDate(pickupDay, closed);
  if (!dueDay) return new Date(Number.NaN);
  return pacificInstant(dueDay, RETURN_DUE_HOUR, 0, 0);
}

export function dueBackWindowLabel(dueAt: Date | string): string {
  const due = typeof dueAt === "string" ? new Date(dueAt) : dueAt;
  if (Number.isNaN(due.getTime())) return "";
  const day = pacificDate(due);
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: PACIFIC, weekday: "short" }).format(due);
  const month = new Intl.DateTimeFormat("en-US", { timeZone: PACIFIC, month: "short", day: "numeric" }).format(due);
  return `${weekday}, ${month} · due by 6 PM`;
}

/** Minutes the plant is open between two instants. Closed days count as zero. */
export function plantMinutesBetween(
  start: Date,
  end: Date,
  closed: readonly string[] = DEFAULT_CLOSED_DATES,
): number {
  if (!(start instanceof Date) || !(end instanceof Date)) return 0;
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return 0;
  let minutes = 0;
  let day = pacificDate(start);
  const last = pacificDate(end);
  for (let i = 0; i < 21; i += 1) {
    if (isPlantDay(day, closed)) {
      const open = pacificInstant(day, PLANT_OPEN_HOUR);
      const close = PLANT_CLOSE_HOUR === 24 ? pacificInstant(addDays(day, 1), 0) : pacificInstant(day, PLANT_CLOSE_HOUR);
      const from = start > open ? start : open;
      const to = end < close ? end : close;
      if (to > from) minutes += Math.round((to.getTime() - from.getTime()) / 60000);
    }
    if (day === last) break;
    day = addDays(day, 1);
  }
  return minutes;
}

export function slaBand(
  now: Date,
  dueAt: Date | string,
  stage: string,
  closed: readonly string[] = DEFAULT_CLOSED_DATES,
): "on_track" | "warning" | "overdue" | "done" {
  if (stage === "driver_handoff") return "done";
  const due = typeof dueAt === "string" ? new Date(dueAt) : dueAt;
  if (Number.isNaN(due.getTime())) return "overdue";
  if (now.getTime() >= due.getTime()) return "overdue";
  const remaining = plantMinutesBetween(now, due, closed);
  if (remaining <= SLA_WARNING_PLANT_MINUTES) return "warning";
  return "on_track";
}

export function slaLabel(band: "on_track" | "warning" | "overdue" | "done"): string {
  switch (band) {
    case "on_track":
      return "On track";
    case "warning":
      return "Due soon";
    case "overdue":
      return "Overdue";
    case "done":
      return "Handed off";
  }
}
