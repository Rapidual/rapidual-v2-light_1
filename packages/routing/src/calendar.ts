import {
  CLOSED_DATES,
  EXTRA_PICKUP_DATES,
  ON_DEMAND_SHIFT_END_MIN,
  SCHEDULED_SHIFT_END_MIN,
} from "./constants.ts";

export function weekdayUtc(isoDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new Error(`bad date ${isoDate}`);
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
}

export function isClosedDate(isoDate: string): boolean {
  return CLOSED_DATES.has(isoDate);
}

export function isDrivingDay(isoDate: string): boolean {
  if (isClosedDate(isoDate)) return false;
  if (EXTRA_PICKUP_DATES.has(isoDate)) return true;
  const day = weekdayUtc(isoDate);
  return day >= 1 && day <= 5;
}

export function shiftEndMin(mode: "scheduled" | "on_demand"): number {
  return mode === "on_demand" ? ON_DEMAND_SHIFT_END_MIN : SCHEDULED_SHIFT_END_MIN;
}

export function addDays(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new Error(`bad date ${isoDate}`);
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return date.toISOString().slice(0, 10);
}

/** Friday laundry comes back Monday. Closed days skip to the next driving day. */
export function returnDate(pickupDate: string): string {
  let date = addDays(pickupDate, 1);
  for (let i = 0; i < 8; i++) {
    if (isDrivingDay(date) && weekdayUtc(date) !== 0 && weekdayUtc(date) !== 6) return date;
    date = addDays(date, 1);
  }
  return date;
}

export function parseClock(value: string): number {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) throw new Error(`bad clock ${value}`);
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = match[3]?.toUpperCase();
  if (meridiem === "PM" && hour < 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;
  return hour * 60 + minute;
}
