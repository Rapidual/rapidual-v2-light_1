import { addDays, weekdayOf } from "@rapidual/shared";

/**
 * Earnings weeks start on Monday. America/Los_Angeles calendar dates.
 * This is the only week-start constant in the driver app.
 * SQL matches it in public.earnings_week_start(date).
 */
export const EARNINGS_WEEK_START_ISODOW = 1;

/** How many completed weeks the Past weeks list asks for. */
export const PAST_WEEK_COUNT = 12;

/** Monday on or before this Los Angeles calendar date. */
export function weekStartOn(iso: string): string {
  const isoDow = weekdayOf(iso) || 7;
  return addDays(iso, EARNINGS_WEEK_START_ISODOW - isoDow);
}

export const weekEndOn = (start: string): string => addDays(start, 6);
