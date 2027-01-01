/**
 * Public Rapidual facts used on rapidual.com. Hours, phone, and email come from
 * @rapidual/shared so the website and the iPhone app stay in step.
 */
import {
  PILOT_ZIPS,
  SERVICE_AREA_ZIPS,
  SERVICE_HOURS,
  SUPPORT_EMAIL,
  SUPPORT_HOURS,
  SUPPORT_PHONE,
  isInServiceArea,
  normalizeZip,
  serviceAreaCity,
  serviceAreaCityList,
} from "@rapidual/shared";
import { BAG_BASE_CENTS, BAG_FLOOR_CENTS, bagSubtotalCents, bagTierCents } from "@rapidual/utils";

export const COMPANY_NAME = "Rapidual, Inc.";
/**
 * TODO(Thomas): the address for mail, like "1 Main St, Irvine, CA 92614". It's on Privacy, Terms, and Support. Until it's here, those pages
 * say TODO where it goes. Don't send the app to Apple while they do.
 */
export const MAILING_ADDRESS: string | null = null;
export const SITE_ORIGIN = "https://rapidual.com";
export const BUNDLE_ID = "com.rapidual.consumer";
/** The team that signs the app. The same one as in apps/consumer/eas.json, where every TestFlight build has used it. */
export const APPLE_TEAM_ID = "T498D72B32";

export const ON_DEMAND_HOURS = "8 AM to 8 PM";
export const CLOSED_HOLIDAYS = "December 25 and January 1";
export const SCHEDULED_HOURS = SERVICE_HOURS;
export const BAG_CAP_LB = 15;
export const DAMAGE_CAP_USD = 100;
/** The defaults of `same_day` in migration 0120 and `on_demand` in 0055. A test fails if either one moves without this. */
export const SAME_DAY = { deliveryCents: 599, withLaundryCents: 399, minimumCents: 1500, answerMinutes: 20, orderFrom: "8 AM", cutoff: "4 PM" } as const;
export const FREE_CANCEL_MINUTES = 2;
export const CARE_WINDOW_HOURS = 48;
export const SEARCH_WORD_RETENTION_DAYS = 60;
export const WASHHQ_PLACEHOLDER_LABEL = "Irvine, CA 92614";

export {
  PILOT_ZIPS,
  SERVICE_AREA_ZIPS,
  SUPPORT_EMAIL,
  SUPPORT_HOURS,
  SUPPORT_PHONE,
  isInServiceArea,
  normalizeZip,
  serviceAreaCity,
  serviceAreaCityList,
  BAG_BASE_CENTS,
  BAG_FLOOR_CENTS,
  bagSubtotalCents,
  bagTierCents,
};

export const SUPPORT_TEL = `tel:+1${SUPPORT_PHONE.replace(/\D/g, "")}`;
export const SUPPORT_MAIL = `mailto:${SUPPORT_EMAIL}`;

export const PROHIBITED_ITEMS = [
  "Hazardous, flammable, or toxic materials",
  "Items soiled with bodily fluids, pests, or mold that needs special handling",
  "Leather, suede, fur, and dry-clean-only garments",
  "Shoes, rugs, drapes, comforters, and other oversized household textiles",
  "Items with rigid hardware that can damage a washer or dryer",
  "Anything that is not clothing or everyday washable linens",
] as const;

export function formatUsdFromCents(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function bagQuote(bags: number): { bags: number; perBagCents: number; totalCents: number } {
  const n = Math.max(0, Math.floor(Number.isFinite(bags) ? bags : 0));
  return {
    bags: n,
    perBagCents: n > 0 ? bagTierCents(n) : 0,
    totalCents: bagSubtotalCents(n),
  };
}

export function checkPilotZip(input: string): {
  raw: string;
  zip: string | null;
  eligible: boolean;
  city: string | null;
} {
  const zip = normalizeZip(input);
  if (!zip) return { raw: input, zip: null, eligible: false, city: null };
  const eligible = isInServiceArea(zip);
  return { raw: input, zip, eligible, city: eligible ? (serviceAreaCity(zip) ?? null) : null };
}

export function storeSlug(value: string): string | null {
  const slug = value.trim().toLowerCase();
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 80 ? slug : null;
}

/** Typography-only name from the door-QR slug. Not a claim that the store is live. */
export function storeNameFromSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function storefrontUrl(slug: string): string {
  return `${SITE_ORIGIN}/store/${slug}`;
}

/** The app's page on the App Store, once it's there. Nothing else is accepted, so a typo can't send people somewhere wrong. */
export function appStoreUrl(): string | null {
  const value = process.env.NEXT_PUBLIC_APP_STORE_URL?.trim() ?? "";
  return /^https:\/\/apps\.apple\.com\/\S+$/.test(value) ? value : null;
}

export function testFlightUrl(): string | null {
  const value = process.env.NEXT_PUBLIC_TESTFLIGHT_URL?.trim();
  return value ? value : null;
}

export function supabasePublicConfig(): { url: string; anonKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return null;
  if (url.includes("YOUR_") || anonKey.includes("YOUR_")) return null;
  return { url: url.replace(/\/$/, ""), anonKey };
}
