/**
 * When Rapidual drives. Founder decision, December 23, 2026: Monday to Friday,
 * 8 AM to 6 PM, and Friday's laundry comes back Monday.
 *
 * The server decides what can be booked, from app_settings.pickup_windows. These
 * values only word what it already does, so change both together.
 */
export const SERVICE_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];
export const SERVICE_HOURS = "Monday to Friday, 8 AM to 6 PM";

/** 0 is Sunday, the same as Date.getDay(). */
export function isServiceWeekday(weekday: number): boolean {
  return SERVICE_WEEKDAYS.includes(weekday);
}

function addDays(isoDate: string, days: number): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
}

/** The first driving day after a date. Same rule as public.next_service_day. */
export function nextServiceDate(isoDate: string): string | null {
  for (let days = 1; days <= 7; days += 1) {
    const date = addDays(isoDate, days);
    if (!date) return null;
    if (isServiceWeekday(date.getUTCDay())) return date.toISOString().slice(0, 10);
  }
  return null;
}

/** Said wherever a customer picks or confirms a day that skips the weekend. Null on other days. */
export function weekendReturnNote(isoDate: string): string | null {
  const back = nextServiceDate(isoDate);
  const tomorrow = addDays(isoDate, 1)?.toISOString().slice(0, 10);
  if (!back || back === tomorrow) return null;
  return "We don't drive on weekends. Friday pickups come back Monday.";
}
