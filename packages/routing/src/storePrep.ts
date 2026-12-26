import { weekdayUtc } from "./calendar.ts";
import { CO_ROUTE_EVENING_CUTOFF_MIN, CO_ROUTE_PACK_LEAD_MINUTES } from "./constants.ts";
import { storeOrderKey } from "./constraints.ts";
import { clockToMinutes, type CoRouteHeld, type StoreSchedule } from "./coRoute.ts";
import type { RoutingStop } from "./types.ts";

const PACIFIC = "America/Los_Angeles";

function pacificParts(iso: string): { date: string; minutes: number } | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: PACIFIC,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)) {
    parts[part.type] = part.value;
  }
  const year = parts.year;
  const month = parts.month;
  const day = parts.day;
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  if (!year || !month || !day || !Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return { date: `${year}-${month}-${day}`, minutes: hour * 60 + minute };
}

function tighterStart(current: number | null | undefined, next: number | null): number | null {
  if (next == null) return current ?? null;
  if (current == null) return next;
  return Math.max(current, next);
}

function tighterEnd(current: number | null | undefined, next: number | null): number | null {
  if (next == null) return current ?? null;
  if (current == null) return next;
  return Math.min(current, next);
}

function dayHours(
  schedule: StoreSchedule | undefined,
  serviceDate: string,
): { openMin: number; closeMin: number } | "closed" | null {
  if (!schedule) return null;
  if (schedule.closedDays?.includes(serviceDate)) return "closed";
  const weekday = weekdayUtc(serviceDate);
  const row = schedule.hours.find((hours) => hours.weekday === weekday);
  if (!row) return "closed";
  const openMin = clockToMinutes(row.opens);
  const closeMin = clockToMinutes(row.closes);
  if (openMin == null || closeMin == null || closeMin <= openMin) return "closed";
  return { openMin, closeMin };
}

export function prepMinutesFor(
  stop: RoutingStop,
  schedule: StoreSchedule | undefined,
  fallback: number,
): number {
  if (stop.prepMinutes != null && Number.isFinite(stop.prepMinutes)) return Math.max(0, Math.round(stop.prepMinutes));
  if (schedule?.prepMinutes != null && Number.isFinite(schedule.prepMinutes)) {
    return Math.max(0, Math.round(schedule.prepMinutes));
  }
  return fallback;
}

export function readyMinutes(
  stop: RoutingStop,
  serviceDate: string,
  prep: number,
): number | null {
  const fromConfirm = confirmPlusPrep(stop, serviceDate, prep);
  if (fromConfirm != null && stop.packReadyMin != null && Number.isFinite(stop.packReadyMin)) {
    return Math.max(stop.packReadyMin, fromConfirm);
  }
  if (fromConfirm != null) return fromConfirm;
  if (stop.packReadyMin != null && Number.isFinite(stop.packReadyMin)) return stop.packReadyMin;
  return null;
}

function confirmPlusPrep(stop: RoutingStop, serviceDate: string, prep: number): number | null {
  if (!stop.confirmedAt) return null;
  const parts = pacificParts(stop.confirmedAt);
  if (!parts) return null;
  if (parts.date < serviceDate) return null;
  if (parts.date > serviceDate) return 24 * 60;
  return parts.minutes + prep;
}

/**
 * Tighten retail pickups to per-store prep time, store hours, and the evening cutoff.
 * A store that cannot be ready the same day is held with its drop. Laundry is unchanged.
 */
export function applyStorePrepWindows(
  stops: RoutingStop[],
  input: {
    serviceDate: string;
    stores?: StoreSchedule[];
    defaultPrepMinutes?: number;
    eveningCutoffMin?: number;
  },
): { stops: RoutingStop[]; held: CoRouteHeld[] } {
  const stores = new Map((input.stores ?? []).map((row) => [row.storeId, row]));
  const fallback = input.defaultPrepMinutes ?? CO_ROUTE_PACK_LEAD_MINUTES;
  const cutoff = input.eveningCutoffMin ?? CO_ROUTE_EVENING_CUTOFF_MIN;
  const heldPickups = new Map<string, string>();
  const next = stops.map((stop) => {
    if (stop.kind !== "retail_store_pickup") return stop;
    if (stop.storeClosed) {
      heldPickups.set(stop.id, "store closed");
      return stop;
    }
    const schedule = stop.storeId ? stores.get(stop.storeId) : undefined;
    const hours = dayHours(schedule, input.serviceDate);
    if (hours === "closed") {
      heldPickups.set(stop.id, "store closed");
      return stop;
    }
    const prep = prepMinutesFor(stop, schedule, fallback);
    const ready = readyMinutes(stop, input.serviceDate, prep);
    const openMin = hours?.openMin ?? stop.storeOpenMin ?? null;
    const closeMin = hours?.closeMin ?? stop.storeCloseMin ?? null;
    const start = tighterStart(tighterStart(stop.windowStartMin, openMin), ready);
    const end = tighterEnd(tighterEnd(stop.windowEndMin, closeMin), cutoff);
    if (start != null && end != null && start >= end) {
      const reason = ready != null && ready >= cutoff ? "prep after evening cutoff" : "store hours leave no pickup window";
      heldPickups.set(stop.id, reason);
      return stop;
    }
    return {
      ...stop,
      windowStartMin: start,
      windowEndMin: end,
      storeOpenMin: openMin,
      storeCloseMin: closeMin,
      packReadyMin: ready,
      prepMinutes: prep,
    };
  });
  const keptPickupKeys = new Set<string>();
  for (const stop of next) {
    if (stop.kind !== "retail_store_pickup" || heldPickups.has(stop.id)) continue;
    const key = storeOrderKey(stop);
    if (key) keptPickupKeys.add(key);
  }
  const kept: RoutingStop[] = [];
  const held: CoRouteHeld[] = [];
  for (const stop of next) {
    const pickupReason = heldPickups.get(stop.id);
    if (pickupReason) {
      held.push({ stopId: stop.id, reason: pickupReason });
      continue;
    }
    const key = storeOrderKey(stop);
    if (stop.kind === "retail_dropoff" && key && !keptPickupKeys.has(key) && stops.some((row) => row.kind === "retail_store_pickup" && storeOrderKey(row) === key)) {
      held.push({ stopId: stop.id, reason: "every store pickup for this order is held" });
      continue;
    }
    kept.push(stop);
  }
  return { stops: kept, held };
}
