import { keep } from "@/lib/lastSeen";
import type { BagCustody, CustodyPhoto, DriverLocationPayload, OrderStage } from "@rapidual/shared";
import { clockLabel, dayLabel, ORDER_STAGE_ORDER, pacificDate, pickupWindowAt, relativeDayLabel } from "@rapidual/shared";
import { BAG_CUSTODY_LABEL, stageLabel } from "@rapidual/utils";
import { PICKUP_WINDOWS } from "@/components/booking/model";
import { arrivalWords } from "@/data/arrival";
import { ocClockMinutes } from "@/staff/lib/ocDate";
import type { LaundryTracking } from "@/data/laundryTracking";
import { ownerId } from "@/lib/live";
import { stepTimesFromBags } from "@/lib/liveOrder";
import { supabase } from "@/lib/supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One leg of the trip, from the driver's own stop. */
export interface TrackLeg {
  serviceDate: string;
  driverId: string | null;
  completedAt: string | null;
}

export interface BagScan { to: BagCustody; at: string }

export interface TrackedOrder {
  id: string;
  routeId: string;
  stage: OrderStage;
  bagCount: number;
  scheduledFor: string;
  address: { line1: string; lat: number; lng: number } | null;
  /** Written by the server when dispatch assigns the pickup. */
  driver: { id: string | null; name: string | null } | null;
  pickup: TrackLeg | null;
  back: TrackLeg | null;
  photos: CustodyPhoto[];
  /** Every scan of each bag, oldest first, by the bag's own id. */
  bagScans: Record<string, BagScan[]>;
  /** When the last bag reached each stage, from the scans. */
  stepTimes: Partial<Record<OrderStage, string>>;
}

export type TrackRead = { status: "ready"; order: TrackedOrder } | { status: "missing" } | { status: "error" };

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const one = (value: unknown): Record<string, unknown> | null => {
  const row: unknown = Array.isArray(value) ? value[0] : value;
  return row && typeof row === "object" ? (row as Record<string, unknown>) : null;
};
const many = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === "object") : [];

/** First name only. The server writes "Your driver" when the profile has no name. */
export function driverFirstName(full: unknown): string | null {
  const name = text(full);
  if (!name || name.toLowerCase() === "your driver") return null;
  return name.split(/\s+/)[0] ?? null;
}

const legFrom = (stops: Record<string, unknown>[], kind: string): TrackLeg | null => {
  const stop = stops.find((s) => s.kind === kind);
  const serviceDate = text(stop?.service_date);
  if (!stop || !serviceDate) return null;
  return { serviceDate, driverId: text(stop.assigned_driver_id), completedAt: stop.status === "completed" ? text(stop.completed_at) : null };
};

export function trackedOrderFromRow(row: Record<string, unknown>, photos: CustodyPhoto[]): TrackedOrder | null {
  const id = text(row.id);
  const scheduledFor = text(row.scheduled_for);
  const createdAt = text(row.created_at);
  const stage = ORDER_STAGE_ORDER.find((s) => s === row.stage);
  if (!id || !scheduledFor || !createdAt || !stage || typeof row.bag_count !== "number") return null;
  const address = one(row.addresses);
  const line1 = text(address?.line1);
  const driver = one(row.driver);
  const stops = many(row.stops);
  const bags = many(row.bags).map((bag) => ({
    bag_events: many(bag.bag_events).flatMap((e) => {
      const at = text(e.created_at);
      const to = text(e.to_status);
      return at && to ? [{ to_status: to as BagCustody, created_at: at }] : [];
    }),
  }));
  const bagScans: TrackedOrder["bagScans"] = {};
  for (const [i, bag] of many(row.bags).entries()) {
    const bagId = text(bag.id);
    if (bagId) bagScans[bagId] = bags[i]!.bag_events.filter((e) => e.to_status in BAG_CUSTODY_LABEL).map((e) => ({ to: e.to_status, at: e.created_at })).sort((a, b) => a.at.localeCompare(b.at));
  }
  const pickup = legFrom(stops, "laundry_pickup");
  const back = legFrom(stops, "laundry_return");
  const stepTimes = stepTimesFromBags(createdAt, bags);
  if (back?.completedAt) stepTimes.delivered = back.completedAt;
  return {
    id, stage, scheduledFor, bagCount: row.bag_count,
    routeId: text(row.route_id) ?? "",
    address: line1 && typeof address?.lat === "number" && typeof address.lng === "number" ? { line1, lat: address.lat, lng: address.lng } : null,
    driver: driver ? { id: text(driver.id), name: driverFirstName(driver.name) } : null,
    pickup, back, photos, stepTimes, bagScans,
  };
}

const PHOTO_BY = new Set(["customer", "driver", "washhq"]);
const PHOTO_URL_SECONDS = 3600;

/** Private photos, opened with a link that lasts an hour. One that can't be opened is left out. */
async function signPhotos(rows: Record<string, unknown>[]): Promise<CustodyPhoto[]> {
  const known = rows.flatMap((r) => {
    const id = text(r.id);
    const path = text(r.storage_path);
    const stage = ORDER_STAGE_ORDER.find((s) => s === r.stage);
    const by = text(r.captured_by);
    const at = text(r.captured_at);
    return id && path && stage && at && by && PHOTO_BY.has(by) ? [{ id, path, stage, at, by: by as CustodyPhoto["capturedBy"] }] : [];
  });
  if (known.length === 0) return [];
  const { data } = await supabase.storage.from("custody-photos").createSignedUrls(known.map((k) => k.path), PHOTO_URL_SECONDS);
  const urls = new Map((data ?? []).flatMap((d) => (d.path && d.signedUrl && !d.error ? [[d.path, d.signedUrl] as const] : [])));
  return known
    .flatMap((k) => {
      const url = urls.get(k.path);
      return url ? [{ id: k.id, stage: k.stage, url, capturedAt: k.at, capturedBy: k.by }] : [];
    })
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
}

export async function fetchTrack(id: string): Promise<TrackRead> {
  if (!UUID.test(id)) return { status: "missing" };
  try {
    const uid = await ownerId();
    if (!uid) return { status: "error" };
    const { data, error } = await supabase
      .from("orders")
      .select("id, route_id, stage, bag_count, scheduled_for, created_at, driver, addresses(line1, lat, lng), stops(kind, status, service_date, assigned_driver_id, completed_at), bags(id, bag_events(to_status, created_at)), custody_photos(id, stage, storage_path, captured_by, captured_at)")
      .eq("id", id)
      .eq("user_id", uid)
      .setHeader(...keep)
      .maybeSingle();
    if (error) return { status: "error" };
    if (!data) return { status: "missing" };
    const row = data as Record<string, unknown>;
    // A photo that can't load must not hide the order.
    const photos = await signPhotos(many(row.custody_photos)).catch(() => []);
    const order = trackedOrderFromRow(row, photos);
    return order ? { status: "ready", order } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

// ── What the screen says ───────────────────────────────────

export interface TrackHeadline { label: string; value: string; detail: string | null; live: boolean }

const AT_WASHHQ: readonly OrderStage[] = ["picked_up", "at_washhq", "washing", "folding", "quality_check"];
export const isEnRoute = (stage: OrderStage) => stage === "driver_enroute_pickup" || stage === "driver_enroute_delivery";

/** The day this order's driver comes: for pickup, or to bring it back. */
export function legDate(order: TrackedOrder): string | null {
  if (order.stage === "delivered") return null;
  return order.stage === "scheduled" || order.stage === "driver_enroute_pickup" ? order.pickup?.serviceDate ?? null : order.back?.serviceDate ?? null;
}

/**
 * From the driver's real route. A time only when the routing engine gave one.
 * `reachable` is false when this phone hasn't heard from us lately, and then nothing counts down.
 */
export function trackingHeadline(order: TrackedOrder, t: LaundryTracking, now = new Date(), reachable = true): TrackHeadline {
  const moving = isEnRoute(order.stage);
  const detail = t.ahead > 0
    ? `${t.driver} has ${t.ahead} ${t.ahead === 1 ? "stop" : "stops"} before yours.`
    : moving ? `${t.driver} is on the way to you.` : `You're ${t.driver}'s next stop.`;
  const when = arrivalWords(t.etaMin, ocClockMinutes(now), moving && t.ahead === 0 && reachable);
  const who = t.leg === "pickup" ? "Your driver" : "Your laundry";
  return {
    label: when?.counting && when.detail ? `${who} is about` : `${who} arrives`,
    value: when ? (when.counting && when.detail ? `${when.value} away` : when.value) : t.ahead === 0 ? "You're next" : "Today",
    detail: when?.detail ? `${when.detail}. ${detail}` : detail,
    live: reachable && t.at !== null,
  };
}

/**
 * The one big line on Track, before arrival times are switched on. A date or a window the server
 * holds, and who the driver is headed to. No minutes: a straight line isn't a drive.
 */
export function trackHeadline(order: TrackedOrder, live: DriverLocationPayload | null, now = new Date()): TrackHeadline {
  const window = pickupWindowAt(order.scheduledFor);
  const pickupDay = order.pickup?.serviceDate ?? pacificDate(new Date(order.scheduledFor));

  if (order.stage === "delivered") {
    const at = order.stepTimes.delivered;
    return { label: "Delivered", value: at ? `${relativeDayLabel(pacificDate(new Date(at)), now)}, ${clockLabel(new Date(at))}` : "Your bags are home", detail: null, live: false };
  }
  if (isEnRoute(order.stage)) {
    const goingHome = order.stage === "driver_enroute_delivery";
    const detail = live
      ? live.nextOrderId && live.nextOrderId !== order.id
        ? "Your driver has another stop first."
        : live.nextOrderId ? "Your driver is headed to you now." : "Your driver is out on your route."
      : null;
    return { label: goingHome ? "Out for delivery" : "Driver on the way", value: goingHome ? "Today" : window ? window.label : relativeDayLabel(pickupDay, now), detail, live: live !== null };
  }
  if (AT_WASHHQ.includes(order.stage)) {
    const day = order.back?.serviceDate;
    if (day && day >= pacificDate(now)) return { label: "Back", value: relativeDayLabel(day, now), detail: null, live: false };
    return { label: "Right now", value: stageLabel(order.stage), detail: day ? `Expected back ${dayLabel(day)}. It's running late.` : null, live: false };
  }
  const late = window !== null && now.getTime() > new Date(order.scheduledFor).getTime() + (window.endHour - window.startHour) * 3_600_000;
  if (late) return { label: "Pickup", value: "Running late", detail: `Your window was ${dayLabel(pickupDay)}, ${window.label}.`, live: false };
  return { label: "Pickup", value: relativeDayLabel(pickupDay, now), detail: window?.label ?? clockLabel(new Date(order.scheduledFor)), live: false };
}

/** Who has this order now. A name shows only for the person dispatch assigned to this leg. */
export function trackDriver(order: TrackedOrder): { title: string; detail: string; assigned: boolean } | null {
  if (order.stage === "delivered") return null;
  if (order.stage === "picked_up") return { title: order.driver?.name ?? "Your driver", detail: "Has your bags, headed to WashHQ", assigned: true };
  const returning = AT_WASHHQ.includes(order.stage) || order.stage === "driver_enroute_delivery";
  const leg = returning ? order.back : order.pickup;
  const assigned = leg ? leg.driverId !== null : order.driver !== null;
  if (!assigned) return { title: "Assigning your driver", detail: returning ? "For your return" : "You'll see who's coming here", assigned: false };
  const same = !leg?.driverId || leg.driverId === order.driver?.id;
  return { title: (same ? order.driver?.name : null) ?? "Your driver", detail: returning ? "Bringing your bags back" : "Picking up your bags", assigned: true };
}
