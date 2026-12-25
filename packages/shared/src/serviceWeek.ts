import { addDays, pacificCivil, weekdayOf } from "./dates.ts";

/**
 * When Rapidual drives. Founder decision, December 23, 2026: Monday to Friday,
 * 8 AM to 6 PM, and Friday's laundry comes back Monday.
 *
 * The server decides what can be booked, from app_settings.pickup_windows. These
 * values only word what it already does, so change both together.
 */
export const SERVICE_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];
export const SERVICE_HOURS = "Monday to Friday, 8 AM to 6 PM";
/** The end of the driving day. A return comes by then. */
export const SERVICE_END = "6 PM";

/** The pickup windows a customer can book. */
export const PICKUP_WINDOWS = [
  { id: "am-8", label: "8–11 AM", startHour: 8, endHour: 11 },
  { id: "mid", label: "11 AM–2 PM", startHour: 11, endHour: 14 },
  { id: "aft", label: "2–6 PM", startHour: 14, endHour: 18 },
] as const;

/** The window an order was booked for, from its start time. Null when it starts at none of them. */
export function pickupWindowAt(scheduledFor: string | Date) {
  const at = new Date(scheduledFor);
  if (Number.isNaN(at.getTime())) return null;
  const { hour } = pacificCivil(at);
  return PICKUP_WINDOWS.find((w) => w.startHour === hour) ?? null;
}

/** 0 is Sunday, the same as Date.getDay(). */
export function isServiceWeekday(weekday: number): boolean {
  return SERVICE_WEEKDAYS.includes(weekday);
}

/** The first driving day after a date. Same rule as public.next_service_day. */
export function nextServiceDate(isoDate: string): string | null {
  for (let days = 1; days <= 7; days += 1) {
    const date = addDays(isoDate, days);
    if (!date) return null;
    if (isServiceWeekday(weekdayOf(date))) return date;
  }
  return null;
}

/** Said wherever a customer picks or confirms a day that skips the weekend. Null on other days. */
export function weekendReturnNote(isoDate: string): string | null {
  const back = nextServiceDate(isoDate);
  const tomorrow = addDays(isoDate, 1);
  if (!back || back === tomorrow) return null;
  return "We don't drive on weekends. Friday pickups come back Monday.";
}
