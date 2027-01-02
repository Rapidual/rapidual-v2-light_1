/**
 * @rapidual/shared — domain types shared across the consumer app, the
 * logistics engine, and (eventually) the driver/ops apps. These mirror the
 * Supabase schema in /supabase/migrations.
 */

// ── Plans ──────────────────────────────────────────────────
export type PlanTier = "starter" | "household" | "premium";

export interface Plan {
  tier: PlanTier;
  name: string;
  /** USD per month */
  price: number;
  /** bags included per week */
  bagsPerWeek: number;
  cadence: "weekly";
  features: string[];
  /** Stripe price id (per environment) */
  stripePriceId?: string;
}

// ── Preferences ────────────────────────────────────────────
export type Detergent = "standard" | "hypoallergenic" | "eco" | "scent_free";
export type FoldStyle = "standard" | "hang_dry" | "kondo" | "ranger_roll";
export type WaterTemp = "cold" | "warm" | "hot";

export interface LaundryPreferences {
  detergent: Detergent;
  fold: FoldStyle;
  waterTemp: WaterTemp;
  starchShirts: boolean;
  separateDelicates: boolean;
  notes?: string;
}

export interface Subscription {
  id: string;
  userId: string;
  plan: PlanTier;
  status: "active" | "paused" | "canceled" | "trialing";
  /** ISO day-of-week the route hits this address, 0=Sun */
  pickupDay: number;
  preferences: LaundryPreferences;
  nextPickupAt: string; // ISO
  skippedWeeks: string[]; // ISO dates of skipped pickups
  stripeSubscriptionId?: string;
  createdAt: string;
}

// ── Addresses ──────────────────────────────────────────────
export interface Address {
  id: string;
  label: string; // "Home", "Work"
  line1: string;
  line2?: string;
  city: string;
  state: string;
  /** Normalized 5-digit ZIP. */
  zip: string;
  /** Confirmed pickup pin. Never a device GPS fix or a fixed fallback. */
  lat: number;
  lng: number;
  routeId?: string;
  /** `mapbox_search` when lat/lng were confirmed from a Mapbox geocode. */
  verifiedSource?: "mapbox_search";
  /** Geocoder point before the customer moved the pin. */
  geocodedLat?: number;
  geocodedLng?: number;
  mapboxId?: string;
}

export { normalizeZip } from "./zip.ts";
export {
  SERVICE_AREA_ZIPS,
  PILOT_ZIPS,
  isPilotZip,
  isInServiceArea,
  serviceAreaCity,
  serviceAreaCityList,
  type ServiceAreaCity,
} from "./serviceArea.ts";

import { hamperCode } from "./hamper.ts";

// ── Orders / chain-of-custody ──────────────────────────────
export type OrderStage =
  | "scheduled"
  | "driver_enroute_pickup"
  | "picked_up"
  | "at_washhq"
  | "washing"
  | "folding"
  | "quality_check"
  | "driver_enroute_delivery"
  | "delivered";

/** What a tag looks like, for a hint in an empty field. The code is random and checked for repeats (0047). */
export const BAG_TAG_EXAMPLE = "RPL-7KQ4WMXR-B1";

/** A bag's code as the server stores it, from however someone typed it: the hamper's own, or an order's tag. */
export const cleanBagTag = (typed: string): string => hamperCode(typed) ?? typed.toUpperCase().replace(/[\s\u2013\u2014-]+/g, "-").replace(/^-|-$/g, "");

/**
 * One row per physical bag. `tagId` is the QR payload, such as
 * `RPL-7KQ4WMXR-B1`. Only the server makes one (0047). Never build it here.
 * Custody is the source of truth; `orders.stage` is derived from the
 * slowest bag so the customer timeline cannot run ahead of a bag.
 */
export type BagCustody =
  | "tagged"
  | "picked_up"
  | "at_washhq"
  | "counted"
  | "washing"
  | "ready"
  | "out_for_delivery"
  | "delivered";

export interface LaundryBag {
  id: string;
  orderId: string;
  tagId: string;
  seq: number;
  custody: BagCustody;
}

export const ORDER_STAGE_ORDER: OrderStage[] = [
  "scheduled",
  "driver_enroute_pickup",
  "picked_up",
  "at_washhq",
  "washing",
  "folding",
  "quality_check",
  "driver_enroute_delivery",
  "delivered",
];

export interface CustodyPhoto {
  id: string;
  stage: OrderStage;
  url: string;
  capturedAt: string;
  capturedBy: "customer" | "driver" | "washhq";
}

export interface Order {
  id: string;
  userId: string;
  addressId: string;
  routeId: string;
  stage: OrderStage;
  bagCount: number;
  /** Ladder price per bag in USD, once known. The charged amount is amount_cents on the server. */
  perBagPrice?: number;
  scheduledFor: string; // ISO
  preferences: LaundryPreferences;
  photos: CustodyPhoto[];
  driver?: DriverSnapshot;
  createdAt: string;
  updatedAt: string;
}

export interface DriverSnapshot {
  id: string;
  name: string;
  vehicle: string;
  lat: number;
  lng: number;
}

// ── Routes (the "dual" core) ───────────────────────────────
export type RouteLoadType = "laundry" | "parcel" | "dual";

export interface Route {
  id: string;
  name: string; // "OC-Irvine-North"
  city: string;
  /** 0=Sun service day */
  serviceDay: number;
  loadType: RouteLoadType;
  /** Share of capacity used in both directions, when measured. */
  utilization: number;
  /** simplified path for the map */
  path: { lat: number; lng: number }[];
  activeSubscribers: number;
  parcelStops: number;
}

// ── Wardrobe / Closed-Loop Commerce (placeholder) ──────────
export interface WardrobeItem {
  id: string;
  title: string;
  reason: string; // why recommended
  category: "tops" | "bottoms" | "outerwear" | "basics" | "care";
  imageUrl?: string;
  partner?: string; // Target, Costco…
  priceFrom?: number;
}

// ── Driver manifest (the "dual" load, ops side) ────────────
/**
 * `pickup` / `redeliver` / `parcel` are the original optimizer kinds.
 * The four route purposes are what dispatch actually assigns.
 * A retail parcel is not on the van until `retail_store_pickup`.
 */
export type StopKind =
  | "pickup"
  | "redeliver"
  | "parcel"
  | "laundry_pickup"
  | "laundry_return"
  | "retail_store_pickup"
  | "retail_dropoff";

export type RouteStopStatus = "pending" | "enroute" | "completed" | "exception";
export type StopException = "no_show" | "wrong_bag_count" | "damaged";

export interface ManifestStop {
  id: string;
  seq: number;
  kind: StopKind;
  customerName: string; // or partner name for parcels
  address: string;
  /** Null when the stop has no confirmed coordinates. Do not invent a depot point. */
  lat: number | null;
  lng: number | null;
  /** stops.coord_source. legacy_default is kept in the database and read as no pin. */
  coordSource?: string | null;
  /** View status for the route list. Database status is `stopStatus`. */
  status: "done" | "active" | "upcoming";
  stopStatus?: RouteStopStatus;
  /** When the driver accepted this stop. Null until then. */
  acceptedAt?: string | null;
  exception?: StopException | null;
  /** laundry */
  bagCount?: number;
  preferences?: LaundryPreferences;
  orderId?: string;
  stage?: OrderStage;
  /** parcel */
  parcelCount?: number;
  partner?: string;
  /** delivery window */
  windowStart?: string;
  windowEnd?: string;
  notes?: string;
  scannedTags?: string[];
  loadedTags?: string[];
}

export interface DriverManifest {
  routeId: string;
  routeName: string;
  serviceDay: number;
  driver: { name: string; vehicle: string };
  utilization: number;
  stops: ManifestStop[];
}

// ── Realtime: driver live-location broadcast ───────────────
/**
 * Private broadcast channel. Clients pass `{ config: { private: true } }`.
 * Keep the pattern in sync with `public.route_channel_id`.
 */
const ROUTE_CHANNEL = /^route:([A-Za-z0-9][A-Za-z0-9_-]*)$/;
export const driverChannel = (routeId: string) => `route:${routeId}`;
/** Route id from a channel topic, or null when the topic is not a single route id. */
export function parseDriverChannel(topic: string): string | null {
  const match = ROUTE_CHANNEL.exec(topic);
  return match?.[1] ?? null;
}
export const DRIVER_LOCATION_EVENT = "driver_location";

export { REPORT_ISSUE_LABEL, isReportIssue, type ReportIssue } from "./reports.ts";
export {
  addDays, clockLabel, dayAndWindow, dayLabel, daySpanLabel, longDayLabel, momentLabel, monthYearLabel, pacificCivil, pacificDate, relativeDayLabel, shortDayLabel, weekdayLabel, weekdayName, weekdayOf, whenLabel, yearDayLabel,
} from "./dates.ts";
export { SUPPORT_EMAIL, SUPPORT_HOURS, SUPPORT_MAIL_URL, SUPPORT_PHONE, SUPPORT_TEL_URL } from "./support.ts";
export { LEGAL_LINKS, PRIVACY_URL, SUPPORT_URL, TERMS_URL } from "./legal.ts";
export { HAMPER_EXAMPLE, hamperCode, showHamper } from "./hamper.ts";
export { isLaundryCare, NO_LAUNDRY_CARE } from "./laundryCare.ts";
export { cleanPhoto, type CleanPhoto } from "./photoBytes.ts";
export { PHOTO_LEAST, photoProblem, photoSize, privateAddress, safePhotoUrl, type PhotoSize } from "./imageCheck.ts";
export { readBranches, readHours, readRetailItems, type BranchFile, type BranchHours, type BranchRow, type RetailItemFile, type RetailItemRow } from "./retailCsv.ts";
export { inBatches, readCatalog, type CatalogFile, type CatalogProblem, type CatalogRow, priceCents } from "./catalogCsv.ts";
export { PICKUP_WINDOWS, SERVICE_END, SERVICE_HOURS, SERVICE_WEEKDAYS, isServiceWeekday, nextServiceDate, pickupWindowAt, weekendReturnNote } from "./serviceWeek.ts";
export {
  countedBagsPush,
  paymentNeededPush,
  displayCardBrand,
  cardBullets,
  laundryReturnLabel,
  type PushCopy,
  isMuted,
  isOrderUpdate,
  MUTABLE_EVENTS,
  PUSH_BUTTONS,
  pushExtras,
  type MutableEvent,
} from "./pushCopy.ts";

export interface DriverLocationPayload {
  lat: number;
  lng: number;
  /** Always a GPS fix. Builds without this flag could send an invented position. */
  gps: true;
  /** The laundry order the driver is heading to now. Null between stops. */
  nextOrderId: string | null;
}
export { storeStatus, timeLabel, type StoreDay } from "./storeHours.ts";
