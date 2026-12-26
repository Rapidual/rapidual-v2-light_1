/**
 * Quiet hours for the comms engine. America/Los_Angeles.
 * Non-urgent check-ins send only from 8:00 AM inclusive to 8:00 PM exclusive.
 * In-flight delivery alerts may send outside that window when the customer opted in.
 */
import { pacificCivil } from "@rapidual/shared";

interface CivilTime { year: number; month: number; day: number; hour: number; minute: number; second: number }

export const COMMS_TIMEZONE = "America/Los_Angeles";
export const SEND_WINDOW_START_HOUR = 8;
export const SEND_WINDOW_END_HOUR = 20;

function civilToUtc(civil: CivilTime): Date {
  const utcGuess = Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute, civil.second);
  const seen = pacificCivil(new Date(utcGuess));
  const seenUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second);
  const wanted = Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute, civil.second);
  return new Date(utcGuess - (seenUtc - wanted));
}

/** True from 8:00:00 PM PT through 7:59:59 AM PT. 8:00:00 AM PT is a sending minute. */
export function isQuietHours(now: Date): boolean {
  const { hour } = pacificCivil(now);
  return hour < SEND_WINDOW_START_HOUR || hour >= SEND_WINDOW_END_HOUR;
}

export function nextSendWindowStart(now: Date): Date {
  const civil = pacificCivil(now);
  const base = new Date(Date.UTC(civil.year, civil.month - 1, civil.day));
  if (civil.hour >= SEND_WINDOW_END_HOUR) base.setUTCDate(base.getUTCDate() + 1);
  return civilToUtc({
    year: base.getUTCFullYear(),
    month: base.getUTCMonth() + 1,
    day: base.getUTCDate(),
    hour: SEND_WINDOW_START_HOUR,
    minute: 0,
    second: 0,
  });
}

export function nextAllowedAt(now: Date, inFlight: boolean, inFlightOptIn: boolean): Date {
  if (!isQuietHours(now)) return new Date(now.getTime());
  if (inFlight && inFlightOptIn) return new Date(now.getTime());
  return nextSendWindowStart(now);
}
