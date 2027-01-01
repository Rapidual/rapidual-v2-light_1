import { supabase } from "./supabase";
import { isLive } from "./live";

export interface PickupSlot {
  serviceDate: string;
  windowLabel: string;
  startsAt: string;
  endsAt: string;
  routeId: string | null;
  routeName: string | null;
  scheduleSource: "route" | "default";
  /** The day the server will bring it back. Null from a server without migration 0047. */
  returnDate: string | null;
  /** Closed days the laundry waits through, such as "Christmas Day". */
  returnClosed: string | null;
}

export interface ClosedDate {
  date: string;
  name: string;
}

function asSlot(value: unknown): PickupSlot | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const serviceDate = typeof row.service_date === "string" ? row.service_date : null;
  const windowLabel = typeof row.window_label === "string" ? row.window_label : null;
  const startsAt = typeof row.starts_at === "string" ? row.starts_at : null;
  const endsAt = typeof row.ends_at === "string" ? row.ends_at : null;
  const source = row.schedule_source === "route" || row.schedule_source === "default" ? row.schedule_source : null;
  if (!serviceDate || !windowLabel || !startsAt || !endsAt || !source) return null;
  return {
    serviceDate,
    windowLabel,
    startsAt,
    endsAt,
    routeId: typeof row.route_id === "string" ? row.route_id : null,
    routeName: typeof row.route_name === "string" ? row.route_name : null,
    scheduleSource: source,
    returnDate: typeof row.return_date === "string" ? row.return_date.slice(0, 10) : null,
    returnClosed: typeof row.return_closed === "string" && row.return_closed ? row.return_closed : null,
  };
}

export interface ServiceWindow {
  label: string;
  start: string;
  end: string;
}

/** Hours from app_settings.pickup_windows, the same row the booking RPC uses. */
export async function fetchServiceWindows(): Promise<ServiceWindow[] | null> {
  if (!(await isLive())) return null;
  const { data, error } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", "pickup_windows")
    .maybeSingle();
  if (error || !data || typeof data.value !== "object" || data.value === null) return null;
  const windows = (data.value as { windows?: unknown }).windows;
  if (!Array.isArray(windows)) return null;
  const parsed: ServiceWindow[] = [];
  for (const item of windows) {
    if (typeof item !== "object" || item === null) continue;
    const row = item as Record<string, unknown>;
    if (typeof row.label !== "string" || typeof row.start !== "string" || typeof row.end !== "string") continue;
    parsed.push({ label: row.label, start: row.start, end: row.end });
  }
  return parsed;
}

/** Dates Rapidual is closed, from the server's one list. Empty when it can't be read, so no date is guessed. */
export async function fetchClosedDates(): Promise<ClosedDate[]> {
  if (!(await isLive())) return [];
  const { data, error } = await supabase.rpc("closed_dates");
  if (error || !Array.isArray(data)) return [];
  return data.flatMap((value: unknown) => {
    const row = value as Record<string, unknown> | null;
    return typeof row?.closed_on === "string" && typeof row.name === "string" ? [{ date: row.closed_on.slice(0, 10), name: row.name }] : [];
  });
}

/** Next pickup days and windows for a saved address. Null when the request fails. */
export async function fetchPickupSlots(addressId: string, count = 6): Promise<PickupSlot[] | null> {
  if (!(await isLive())) return null;
  const { data, error } = await supabase.rpc("available_pickup_days", {
    p_address: addressId,
    p_count: count,
  });
  if (error || !Array.isArray(data)) return null;
  const slots = data.map(asSlot).filter((slot): slot is PickupSlot => slot !== null);
  return slots;
}
