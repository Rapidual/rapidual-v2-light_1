import { pacificCivil, pacificDate, weekdayOf } from "@rapidual/shared";

/** Minutes since midnight in Orange County. Ignores the phone's timezone. */
export function ocClockMinutes(now = new Date()): number {
  const { hour, minute } = pacificCivil(now);
  return hour * 60 + minute;
}

/** Calendar date in Orange County. Matches `public.oc_today()`. */
export const ocToday = (now = new Date()): string => pacificDate(now);

export const ocWeekday = (iso = ocToday()): number => weekdayOf(iso);
