import {
  addDays,
  isInServiceArea,
  pacificCivil,
  pacificDate,
  weekdayOf,
} from "@rapidual/shared";
import {
  CLOSED_MONTH_DAYS,
  ON_DEMAND_CLOSE_HOUR,
  ON_DEMAND_OPEN_HOUR,
  SCHEDULED_CLOSE_HOUR,
  SCHEDULED_OPEN_HOUR,
  SCHEDULED_WEEKDAYS,
} from "./policy.ts";

export type ServiceMode = "on_demand" | "scheduled";

export interface HoursCheck {
  open: boolean;
  mode: ServiceMode;
  reason: string | null;
  /** Next Pacific calendar day a pickup can start, or today when open. */
  nextPickupDate: string | null;
  /** When the laundry comes back. Null when nothing can be booked. */
  returnDate: string | null;
  returnNote: string | null;
}

const monthDay = (isoDate: string): string => isoDate.slice(5);

/** True on Christmas Day and New Year's Day, and on any extra closed date. */
export function isClosedDate(isoDate: string, extraClosedDates: readonly string[] = []): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  return CLOSED_MONTH_DAYS.includes(monthDay(isoDate)) || extraClosedDates.includes(isoDate);
}

export function isScheduledWeekday(isoDate: string): boolean {
  return SCHEDULED_WEEKDAYS.includes(weekdayOf(isoDate));
}

/** The next day Rapidual drives a scheduled pickup, including today when it still can. */
export function nextScheduledDate(isoDate: string, extraClosedDates: readonly string[] = []): string | null {
  for (let days = 0; days <= 14; days += 1) {
    const date = days === 0 ? isoDate : addDays(isoDate, days);
    if (!date) return null;
    if (isScheduledWeekday(date) && !isClosedDate(date, extraClosedDates)) return date;
  }
  return null;
}

/** Laundry comes back the next driving day. Friday pickups come back Monday. Closed days skip. */
export function returnDateForPickup(pickupDate: string, extraClosedDates: readonly string[] = []): string | null {
  for (let days = 1; days <= 14; days += 1) {
    const date = addDays(pickupDate, days);
    if (!date) return null;
    if (isScheduledWeekday(date) && !isClosedDate(date, extraClosedDates)) return date;
  }
  return null;
}

function nextOnDemandDate(isoDate: string, hour: number, extraClosedDates: readonly string[]): string | null {
  const startToday = !isClosedDate(isoDate, extraClosedDates) && hour < ON_DEMAND_CLOSE_HOUR;
  if (startToday && hour >= ON_DEMAND_OPEN_HOUR) return isoDate;
  const from = startToday && hour < ON_DEMAND_OPEN_HOUR ? isoDate : addDays(isoDate, 1);
  if (!from) return null;
  for (let days = 0; days <= 14; days += 1) {
    const date = days === 0 ? from : addDays(from, days);
    if (!date) return null;
    if (!isClosedDate(date, extraClosedDates)) return date;
  }
  return null;
}

function returnNoteFor(pickupDate: string, returnDate: string | null): string | null {
  if (!returnDate) return null;
  const tomorrow = addDays(pickupDate, 1);
  if (returnDate === tomorrow) return null;
  if (weekdayOf(pickupDate) === 5) return "We don't drive on weekends. Friday pickups come back Monday.";
  return `This pickup comes back ${returnDate}.`;
}

/**
 * Live service hours for a reorder. On-demand is 8 AM–8 PM every day in the
 * 21 OC ZIPs. Scheduled is Monday–Friday 8 AM–6 PM. Both close Dec 25 and Jan 1.
 */
export function checkServiceHours(input: {
  now: Date;
  zip: string;
  mode: ServiceMode;
  extraClosedDates?: readonly string[];
}): HoursCheck {
  const extra = input.extraClosedDates ?? [];
  const zipOk = isInServiceArea(input.zip);
  const civil = pacificCivil(input.now);
  const today = pacificDate(input.now);
  const closedToday = isClosedDate(today, extra);

  if (!zipOk) {
    return {
      open: false,
      mode: input.mode,
      reason: "That address is outside Rapidual's 21 Orange County ZIPs.",
      nextPickupDate: null,
      returnDate: null,
      returnNote: null,
    };
  }

  if (input.mode === "on_demand") {
    const inHours = civil.hour >= ON_DEMAND_OPEN_HOUR && civil.hour < ON_DEMAND_CLOSE_HOUR;
    const open = inHours && !closedToday;
    const nextPickupDate = open ? today : nextOnDemandDate(today, civil.hour, extra);
    const returnDate = nextPickupDate; // same-day on-demand return window is still that service day
    let reason: string | null = null;
    if (closedToday) reason = "We're closed today.";
    else if (!inHours) reason = "Pick up now is 8 AM to 8 PM.";
    return {
      open,
      mode: "on_demand",
      reason,
      nextPickupDate,
      returnDate: open ? today : returnDate,
      returnNote: null,
    };
  }

  const weekday = isScheduledWeekday(today);
  const inHours = civil.hour >= SCHEDULED_OPEN_HOUR && civil.hour < SCHEDULED_CLOSE_HOUR;
  const open = weekday && inHours && !closedToday;
  let nextPickupDate: string | null;
  if (open) nextPickupDate = today;
  else if (weekday && !closedToday && civil.hour < SCHEDULED_OPEN_HOUR) nextPickupDate = today;
  else nextPickupDate = nextScheduledDate(addDays(today, 1) || today, extra);

  const returnDate = nextPickupDate ? returnDateForPickup(nextPickupDate, extra) : null;
  let reason: string | null = null;
  if (closedToday) reason = "We're closed today.";
  else if (!weekday) reason = "Scheduled pickups are Monday to Friday.";
  else if (!inHours) reason = "Scheduled pickups are 8 AM to 6 PM.";

  return {
    open,
    mode: "scheduled",
    reason,
    nextPickupDate,
    returnDate,
    returnNote: nextPickupDate ? returnNoteFor(nextPickupDate, returnDate) : null,
  };
}
