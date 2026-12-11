/**
 * Earnings weeks start on Monday. America/Los_Angeles calendar dates.
 * This is the only week-start constant in the driver app.
 * SQL matches it in public.earnings_week_start(date).
 */
export const EARNINGS_WEEK_START_ISODOW = 1;

/** How many completed weeks the Past weeks list asks for. */
export const PAST_WEEK_COUNT = 12;

export function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year ?? 2026, (month ?? 1) - 1, day ?? 1));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Monday on or before this Los Angeles calendar date. */
export function weekStartOn(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year ?? 2026, (month ?? 1) - 1, day ?? 1));
  const isoDow = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - (isoDow - EARNINGS_WEEK_START_ISODOW));
  return date.toISOString().slice(0, 10);
}

export function weekEndOn(start: string): string {
  return addIsoDays(start, 6);
}

function formatParts(iso: string, options: Intl.DateTimeFormatOptions): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year ?? 2026, (month ?? 1) - 1, day ?? 1, 12));
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(date);
}

export function formatShortDate(iso: string): string {
  return formatParts(iso, { month: "short", day: "numeric" });
}

export function formatWeekdayDate(iso: string): string {
  return formatParts(iso, { weekday: "short", month: "short", day: "numeric" });
}

export function formatWeekSpan(start: string, end: string): string {
  return `${formatShortDate(start)} – ${formatShortDate(end)}`;
}

export function formatWeekdayLong(iso: string): string {
  return formatParts(iso, { weekday: "long", month: "long", day: "numeric" });
}
