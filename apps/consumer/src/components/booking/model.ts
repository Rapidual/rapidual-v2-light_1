import type { Address, Route } from "@rapidual/shared";
import { isInServiceArea } from "@rapidual/shared";
import { matchRoutes, slotStatus } from "@rapidual/logistics-engine";
import { currency, quoteLaundryCharge } from "@rapidual/utils";
/** Next N calendar occurrences of a weekday (0 = Sunday), starting tomorrow. */
function nextServiceDates(serviceDay: number, count = 4): Date[] {
  const out: Date[] = [];
  const cursor = new Date();
  cursor.setHours(8, 0, 0, 0);
  let guard = 0;
  while (out.length < count && guard < 60) {
    guard += 1;
    cursor.setDate(cursor.getDate() + 1);
    if (cursor.getDay() === serviceDay) out.push(new Date(cursor));
  }
  return out;
}

export const MAX_BAGS = 40;

export const PICKUP_WINDOWS = [
  { id: "am-8", label: "8–11 AM", startHour: 8, endHour: 11 },
  { id: "mid", label: "11 AM–2 PM", startHour: 11, endHour: 14 },
  { id: "aft", label: "2–5 PM", startHour: 14, endHour: 17 },
  { id: "eve", label: "5–8 PM", startHour: 17, endHour: 20 },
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

/** Laundry comes back the day after pickup. There is no same-day add-on. */
export function returnLabel(isoDate: string): string {
  const pickup = dateFromISO(isoDate);
  const back = new Date(pickup.getFullYear(), pickup.getMonth(), pickup.getDate() + 1);
  const formatted = back.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  return `Back ${formatted}`;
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

export function serviceDays(serviceDay: number, committed: Record<string, number> | null, count = 4): DayOption[] {
  return nextServiceDates(serviceDay, count).map((date) => {
    const isoDate = localISODate(date);
    const bags = committed?.[isoDate];
    return { isoDate, full: bags == null ? false : slotStatus(bags).full };
  });
}

/** Next open days when the address has no route day yet. No invented slot counts. */
export function upcomingDays(count = 4): DayOption[] {
  const out: DayOption[] = [];
  const cursor = new Date();
  cursor.setHours(12, 0, 0, 0);
  while (out.length < count) {
    cursor.setDate(cursor.getDate() + 1);
    out.push({ isoDate: localISODate(cursor), full: false });
  }
  return out;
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
  const quote = quoteLaundryCharge(bags);
  const highlight = Math.min(5, Math.max(1, bags));
  const tiers = [1, 2, 3, 4, 5].map((n) => {
    const tier = quoteLaundryCharge(n);
    return { bags: n, label: n === 5 ? "5+" : String(n), cents: tier.tierCents, current: n === highlight };
  });
  return { bags: quote.bags, tierCents: quote.tierCents, amountCents: quote.amountCents, tiers };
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
  const now = quoteLaundryCharge(bags);
  const next = quoteLaundryCharge(bags + 1);
  const delta = next.amountCents - now.amountCents;
  const sign = delta >= 0 ? "+" : "−";
  return `Add a ${ordinal(bags + 1)} bag and every bag drops to ${money(next.tierCents)}. Your total would be ${money(next.amountCents)} (${sign}${money(Math.abs(delta))}).`;
}

export function windowStartLabel(id: WindowId): string {
  switch (id) {
    case "am-8": return "8 AM";
    case "mid": return "11 AM";
    case "aft": return "2 PM";
    case "eve": return "5 PM";
  }
}
