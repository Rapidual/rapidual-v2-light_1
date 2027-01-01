/**
 * Every date and time the app shows. Orange County time, whatever the phone is
 * set to, because pickups happen there.
 *
 *   dayLabel("2026-12-08")              Tue, Dec 8
 *   dayAndWindow("2026-12-08", "2–6 PM")  Tue, Dec 8 · 2–6 PM
 *   clockLabel(instant)                 2:15 PM
 *   momentLabel(instant)                Tue, Dec 8 · 2:15 PM
 *
 * A day is "2026-12-08", from a database date. An instant is a timestamp. Give
 * an instant to dayLabel and it finds the day in Orange County. Nothing here
 * throws: a value it can't read is "", so a screen never shows "Invalid Date".
 */
export const PACIFIC = "America/Los_Angeles";

type When = string | Date;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

const instant = (at: When): Date | null => {
  const date = typeof at === "string" ? new Date(at) : at;
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Some phones put a narrow space before AM and PM. Plain spaces read and test the same everywhere. */
const format = (date: Date, timeZone: string, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat("en-US", { timeZone, ...options }).format(date).replace(/[\u00a0\u202f]/g, " ");

/** The calendar day in Orange County, as the database writes it. */
export function pacificDate(at: When = new Date()): string {
  const date = instant(at);
  return date ? new Intl.DateTimeFormat("en-CA", { timeZone: PACIFIC }).format(date) : "";
}

/** The day a value means. A plain date is that date. An instant is its day in Orange County. */
const dayOf = (value: When): string => (typeof value === "string" && DAY.test(value) ? value : pacificDate(value));

function civil(value: When, options: Intl.DateTimeFormatOptions): string {
  const match = DAY.exec(dayOf(value));
  if (!match) return "";
  // Noon UTC keeps the date the same in every zone.
  return format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12)), "UTC", options);
}

/** "Tue, Dec 8". The year shows only for a day in an earlier year. */
export function dayLabel(value: When, now: Date = new Date()): string {
  const past = dayOf(value).slice(0, 4) < pacificDate(now).slice(0, 4);
  return civil(value, { weekday: "short", month: "short", day: "numeric", ...(past ? { year: "numeric" as const } : {}) });
}

/** "Tuesday, December 8", for VoiceOver and headings with room. */
export const longDayLabel = (value: When): string => civil(value, { weekday: "long", month: "long", day: "numeric" });

/** "Tuesday" */
export const weekdayLabel = (value: When): string => civil(value, { weekday: "long" });

/** "Tuesday" for 2. 0 is Sunday, the same as Date.getDay(). */
export const weekdayName = (day: number): string => weekdayLabel(addDays("2023-01-01", day));

/** "Dec 8" */
export const shortDayLabel = (value: When): string => civil(value, { month: "short", day: "numeric" });

/** "Jan 31, 2029". For a date where the year matters, such as when a license runs out. */
export const yearDayLabel = (value: When): string => civil(value, { month: "short", day: "numeric", year: "numeric" });

/** "December 2026" */
export const monthYearLabel = (value: When): string => civil(value, { month: "long", year: "numeric" });

/** "Dec 7 – Dec 13" */
export const daySpanLabel = (start: When, end: When): string => `${shortDayLabel(start)} – ${shortDayLabel(end)}`;

/** Today, Tomorrow, or "Tue, Dec 8". */
export function relativeDayLabel(value: When, now: Date = new Date()): string {
  const day = dayOf(value);
  if (day === pacificDate(now)) return "Today";
  if (day === addDays(pacificDate(now), 1)) return "Tomorrow";
  return dayLabel(value, now);
}

/** "2:15 PM" */
export function clockLabel(at: When): string {
  const date = instant(at);
  return date ? format(date, PACIFIC, { hour: "numeric", minute: "2-digit" }) : "";
}

/** "Tue, Dec 8 · 2:15 PM" */
export const momentLabel = (at: When, now: Date = new Date()): string => [dayLabel(at, now), clockLabel(at)].filter(Boolean).join(" · ");

/** The time today, and the day with it before that. */
export const whenLabel = (at: When, now: Date = new Date()): string =>
  pacificDate(at) === pacificDate(now) ? clockLabel(at) : momentLabel(at, now);

/** "Tue, Dec 8 · 2–6 PM". Just the day when the stop has no window. */
export const dayAndWindow = (value: When, window?: string | null, now: Date = new Date()): string =>
  [dayLabel(value, now), window].filter(Boolean).join(" · ");

export function addDays(day: string, days: number): string {
  const match = DAY.exec(day);
  if (!match) return "";
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days)).toISOString().slice(0, 10);
}

/** 0 is Sunday. */
export function weekdayOf(day: string): number {
  const match = DAY.exec(day);
  return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay() : Number.NaN;
}

export interface CivilTime { year: number; month: number; day: number; hour: number; minute: number; second: number }

/** The clock on the wall in Orange County. */
export function pacificCivil(now: Date): CivilTime {
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: PACIFIC, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(now)) parts[part.type] = part.value;
  const read = (key: string) => Number(parts[key]);
  // Some engines call midnight 24.
  return { year: read("year"), month: read("month"), day: read("day"), hour: read("hour") % 24, minute: read("minute"), second: read("second") };
}
