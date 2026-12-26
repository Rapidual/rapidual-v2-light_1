import { isInServiceArea, normalizeZip, PILOT_ZIPS, serviceAreaCity } from "@rapidual/shared";

export { PILOT_ZIPS };

export const DELIVERY_OPENS_HOUR = 8;
export const DELIVERY_CLOSES_HOUR = 20;
export const STORE_PAGE = "https://rapidual.com/store";
export const BADGE_LABEL = "Same-Day Local Delivery by Rapidual";

const CLOSED_MD = new Set(["12-25", "01-01"]);

export interface WidgetCheck {
  zip: string | null;
  inArea: boolean;
  city: string | null;
  openNow: boolean;
  closedToday: boolean;
  windowCopy: string;
  storeUrl: string | null;
  storeName: string | null;
}

const pacificParts = (now: Date): { month: string; day: string; hour: number; year: string } => {
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now)) parts[part.type] = part.value;
  return {
    year: parts.year ?? "",
    month: parts.month ?? "",
    day: parts.day ?? "",
    hour: Number(parts.hour) % 24,
  };
};

export function isClosedDeliveryDay(now: Date = new Date()): boolean {
  const { month, day } = pacificParts(now);
  return CLOSED_MD.has(`${month}-${day}`);
}

export function isDeliveryHour(now: Date = new Date()): boolean {
  if (isClosedDeliveryDay(now)) return false;
  const { hour } = pacificParts(now);
  return hour >= DELIVERY_OPENS_HOUR && hour < DELIVERY_CLOSES_HOUR;
}

/** Honest same-day window: 8 AM–8 PM, closed December 25 and January 1. */
export function deliveryWindowCopy(now: Date = new Date()): string {
  if (isClosedDeliveryDay(now)) {
    const { month } = pacificParts(now);
    const name = month === "12" ? "Christmas Day" : "New Year's Day";
    return `Closed ${name}. Same-day local delivery runs 8 AM–8 PM, and resumes the next open day.`;
  }
  if (isDeliveryHour(now)) {
    return "Same-day local delivery today, 8 AM–8 PM. Order now for delivery in that window.";
  }
  const { hour } = pacificParts(now);
  if (hour < DELIVERY_OPENS_HOUR) {
    return "Same-day local delivery today, 8 AM–8 PM. Drivers start at 8 AM.";
  }
  return "Same-day local delivery is done for today. Next window is 8 AM–8 PM, except December 25 and January 1.";
}

export function storeDeepLink(slug: string | null | undefined): string | null {
  const clean = (slug ?? "").trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(clean) || clean.length > 80) return null;
  return `${STORE_PAGE}/${clean}`;
}

export function checkDeliveryZip(zip: unknown, now: Date = new Date(), store?: { slug?: string | null; name?: string | null }): WidgetCheck {
  const normalized = normalizeZip(zip);
  const inArea = typeof zip === "string" ? isInServiceArea(zip) : normalized != null && isInServiceArea(normalized);
  const city = normalized ? serviceAreaCity(normalized) ?? null : null;
  const name = (store?.name ?? "").replace(/<[^>]*>/g, "").trim() || null;
  return {
    zip: normalized,
    inArea,
    city: inArea ? city : null,
    openNow: inArea && isDeliveryHour(now),
    closedToday: isClosedDeliveryDay(now),
    windowCopy: deliveryWindowCopy(now),
    storeUrl: storeDeepLink(store?.slug),
    storeName: name,
  };
}

export function widgetStatusLine(check: WidgetCheck): string {
  if (!check.zip) return "Enter a 5-digit ZIP to see if same-day local delivery is available.";
  if (!check.inArea) return `Rapidual does not deliver to ${check.zip} yet. Same-day local delivery covers 21 Orange County pilot ZIPs.`;
  const where = check.city ? `${check.city} (${check.zip})` : check.zip;
  return `${where} is in the Rapidual delivery area. ${check.windowCopy}`;
}
