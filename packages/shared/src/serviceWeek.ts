import { addDays, pacificCivil, weekdayOf } from "./dates.ts";

/**
 * When Rapidual drives. Founder decision, January 1, 2027: every day, all hours.
 *
 * The server decides what can be booked, from app_settings.pickup_windows. These
 * values only word what it already does, so change both together.
 */
export const SERVICE_WEEKDAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6];
export const SERVICE_HOURS = "Every day, all hours";
/** When a return is due. The driving day itself no longer ends at this hour. */
export const SERVICE_END = "6 PM";

/** The pickup windows a customer can book. They cover the whole day. */
export const PICKUP_WINDOWS = [
  { id: "night", label: "12–4 AM", startHour: 0, endHour: 4 },
  { id: "early", label: "4–8 AM", startHour: 4, endHour: 8 },
  { id: "am-8", label: "8–11 AM", startHour: 8, endHour: 11 },
  { id: "mid", label: "11 AM–2 PM", startHour: 11, endHour: 14 },
  { id: "aft", label: "2–6 PM", startHour: 14, endHour: 18 },
  { id: "eve", label: "6–10 PM", startHour: 18, endHour: 22 },
  { id: "late", label: "10 PM–12 AM", startHour: 22, endHour: 24 },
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

/** Weekends are driving days now. A closed day is named by the server, not here. */
export function weekendReturnNote(_isoDate: string): string | null {
  return null;
}
