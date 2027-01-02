import type { RoutingStop } from "./types.ts";

const PACIFIC = "America/Los_Angeles";

export interface StoredPickupWindow {
  startMin: number;
  endMin: number;
}

function clockMinutes(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  // 24:00 is midnight at the end of the day. A window can close then.
  if (hour === 24 && minute === 0) return 24 * 60;
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

/** Pickup windows stored in app_settings.pickup_windows. Empty when the setting has none. */
export function pickupWindowsFromSettings(value: unknown): StoredPickupWindow[] {
  const windows = value && typeof value === "object" ? (value as { windows?: unknown }).windows : null;
  if (!Array.isArray(windows)) return [];
  return windows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const startMin = clockMinutes((row as { start?: unknown }).start);
    const endMin = clockMinutes((row as { end?: unknown }).end);
    if (startMin == null || endMin == null || endMin <= startMin) return [];
    return [{ startMin, endMin }];
  });
}

function pacificClock(scheduledFor: string): { hour: number; minute: number } | null {
  const at = new Date(scheduledFor);
  if (Number.isNaN(at.getTime())) return null;
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: PACIFIC,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)) {
    parts[part.type] = part.value;
  }
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return { hour, minute };
}

/**
 * The booked pickup window that contains orders.scheduled_for.
 * Null when that time is missing or falls in no stored window.
 */
export function bookedPickupWindow(scheduledFor: string | null | undefined, windows: StoredPickupWindow[]): StoredPickupWindow | null {
  if (!scheduledFor || windows.length === 0) return null;
  const clock = pacificClock(scheduledFor);
  if (!clock) return null;
  const minute = clock.hour * 60 + clock.minute;
  return windows.find((window) => window.startMin <= minute && minute < window.endMin) ?? null;
}

export function stopHasWindow(stop: Pick<RoutingStop, "windowStartMin" | "windowEndMin">): boolean {
  return stop.windowStartMin != null || stop.windowEndMin != null;
}

/**
 * Attach the pickup window already stored on a scheduled laundry order.
 * Returns, store stops, on-demand pickups, and times outside a stored window stay untimed.
 * A window already on the stop is left as sent.
 */
export function attachStoredPickupWindows<T extends RoutingStop>(
  stops: T[],
  input: {
    scheduledForByOrder: Map<string, string>;
    onDemandOrderIds: Set<string>;
    windows: StoredPickupWindow[];
  },
): T[] {
  return stops.map((stop) => {
    if (stopHasWindow(stop)) return stop;
    if (stop.kind !== "laundry_pickup" || !stop.orderId) return stop;
    if (input.onDemandOrderIds.has(stop.orderId)) return stop;
    const window = bookedPickupWindow(input.scheduledForByOrder.get(stop.orderId), input.windows);
    if (!window) return stop;
    return { ...stop, windowStartMin: window.startMin, windowEndMin: window.endMin };
  });
}
