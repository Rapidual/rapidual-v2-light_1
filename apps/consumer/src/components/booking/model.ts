import type { Address, Route } from "@rapidual/shared";
import { isInServiceArea, nextServiceDate, weekendReturnNote } from "@rapidual/shared";
import { matchRoutes } from "@rapidual/logistics-engine";
import { bagSubtotalCents, bagTierCents, currency } from "@rapidual/utils";

export const MAX_BAGS = 40;

export const PICKUP_WINDOWS = [
  { id: "am-8", label: "8–11 AM", startHour: 8, endHour: 11 },
  { id: "mid", label: "11 AM–2 PM", startHour: 11, endHour: 14 },
  { id: "aft", label: "2–6 PM", startHour: 14, endHour: 18 },
] as const;

export type WindowId = (typeof PICKUP_WINDOWS)[number]["id"];

export function windowById(id: string | null) {
  return PICKUP_WINDOWS.find((w) => w.id === id) ?? null;
}

export function localISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function dateFromISO(isoDate: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/** What the server said about one pickup day's return. */
export interface ReturnInfo {
  serviceDate: string;
  returnDate: string | null;
  returnClosed: string | null;
}

/** The server's return date. The weekday rule covers a server that doesn't send one yet. */
export function returnDateFor(info: ReturnInfo): string | null {
  return info.returnDate ?? nextServiceDate(info.serviceDate);
}

/** Laundry comes back the next driving day. There is no same-day add-on. */
export function returnLabel(info: ReturnInfo): string | null {
  const back = returnDateFor(info);
  return back ? `Back ${dayLabel(back)}` : null;
}

/** Why it isn't back the next day. A closed day is named. Null when it is back the next day. */
export function returnNote(info: ReturnInfo): string | null {
  const back = returnDateFor(info);
  if (back && info.returnClosed) return `We're closed ${info.returnClosed}. This pickup comes back ${dayLabel(back)}.`;
  return weekendReturnNote(info.serviceDate);
}

/** "Closed Christmas Day (Fri, Dec 25)." for closed days a customer would look for in the days on offer. */
export function closedDatesLine(closed: readonly { date: string; name: string }[], lastOffered: string | null, today = pacificToday()): string | null {
  const shown = closed.filter((c) => c.date >= today && lastOffered !== null && c.date <= lastOffered);
  return shown.length > 0 ? `Closed ${shown.map((c) => `${c.name} (${dayLabel(c.date)})`).join(" and ")}.` : null;
}

export function dayLabel(isoDate: string): string {
  return dateFromISO(isoDate).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

export function dayA11y(isoDate: string): string {
  return dateFromISO(isoDate).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

export function scheduledISO(isoDate: string, startHour: number): string {
  const day = dateFromISO(isoDate);
  day.setHours(startHour, 0, 0, 0);
  return day.toISOString();
}

export interface DayOption {
  isoDate: string;
  full: boolean;
}

export function addressInArea(address: Address): boolean {
  return isInServiceArea(address.zip);
}

/** A saved Mapbox pin in a pilot ZIP. The route day still comes from the server. */
export function canBookAddress(address: Address): boolean {
  return address.verifiedSource === "mapbox_search" && addressInArea(address);
}

const SAVED_ADDRESS = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A row already stored for this member. Local drafts are not bookable. */
export function isSavedAddressId(id: string): boolean {
  return SAVED_ADDRESS.test(id);
}

/** Calendar date in Pacific time, matching the booking trigger. */
export function pacificToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now);
}

/** Drop today and anything earlier. The server list already starts tomorrow. */
export function futureServiceDates(dates: readonly string[], today = pacificToday()): string[] {
  return dates.filter((iso) => iso > today);
}

export function matchingSlot<T extends { serviceDate: string; windowLabel: string; startsAt: string }>(
  slots: readonly T[],
  dateISO: string,
  windowLabel: string,
  today = pacificToday(),
): T | null {
  if (dateISO <= today) return null;
  return slots.find((slot) => slot.serviceDate === dateISO && slot.windowLabel === windowLabel) ?? null;
}

export function routeForAddress(address: Address, routes: Route[]): Route | null {
  if (address.routeId) {
    const named = routes.find((r) => r.id === address.routeId);
    if (named) return named;
  }
  return matchRoutes(address, routes, 100)[0]?.route ?? null;
}

export function money(cents: number): string {
  return currency(cents / 100);
}

export function spokenMoney(cents: number): string {
  const whole = Math.floor(cents / 100);
  const rest = cents % 100;
  if (rest === 0) return `${whole} dollars`;
  return `${whole} dollars and ${rest} cents`;
}

export interface PriceView {
  bags: number;
  tierCents: number;
  amountCents: number;
  tiers: { bags: number; label: string; cents: number; current: boolean }[];
}

export function priceView(bags: number): PriceView {
  const highlight = Math.min(5, Math.max(1, bags));
  const tiers = [1, 2, 3, 4, 5].map((n) => {
    return { bags: n, label: n === 5 ? "5+" : String(n), cents: bagTierCents(n), current: n === highlight };
  });
  return { bags, tierCents: bagTierCents(bags), amountCents: bagSubtotalCents(bags), tiers };
}

function ordinal(n: number): string {
  const mod = n % 100;
  if (mod >= 11 && mod <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

export function nextBagLine(bags: number): string | null {
  if (bags < 1 || bags >= 5) return null;
  const nextCents = bagSubtotalCents(bags + 1);
  const delta = nextCents - bagSubtotalCents(bags);
  const sign = delta >= 0 ? "+" : "−";
  return `Add a ${ordinal(bags + 1)} bag and every bag drops to ${money(bagTierCents(bags + 1))}. Your total would be ${money(nextCents)} (${sign}${money(Math.abs(delta))}).`;
}

export function windowStartLabel(id: WindowId): string {
  switch (id) {
    case "am-8": return "8 AM";
    case "mid": return "11 AM";
    case "aft": return "2 PM";
  }
}
