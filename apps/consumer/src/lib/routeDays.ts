import { supabase } from "@/lib/supabase";

export interface RouteDays { routeId: string; name: string; zips: string[]; weekdays: number[]; /** Weekday to pickups booked from tomorrow on. */ booked: Record<string, number> }

const numbers = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : []);
export function readRouteDays(value: unknown): RouteDays | null {
  if (typeof value !== "object" || value === null) return null;
  const r = value as Record<string, unknown>;
  if (typeof r.route_id !== "string" || typeof r.name !== "string") return null;
  const booked = typeof r.booked === "object" && r.booked !== null ? Object.fromEntries(Object.entries(r.booked).filter((e): e is [string, number] => typeof e[1] === "number")) : {};
  return { routeId: r.route_id, name: r.name.replace(/^OC · /, ""), zips: Array.isArray(r.zips) ? r.zips.filter((z): z is string => typeof z === "string") : [], weekdays: numbers(r.weekdays), booked };
}

/** Admin: every route and its pickup weekdays. Null when it couldn't be read. */
export async function fetchRouteDays(): Promise<RouteDays[] | null> {
  try {
    const { data, error } = await supabase.rpc("pickup_weekdays");
    return error || !Array.isArray(data) ? null : data.flatMap((row) => readRouteDays(row) ?? []);
  } catch {
    return null;
  }
}

/** How many booked pickups are left on a dropped day, or what went wrong. */
export async function saveRouteDays(routeId: string, weekdays: readonly number[]): Promise<{ left: number } | { problem: string }> {
  try {
    const { data, error } = await supabase.rpc("set_pickup_weekdays", { p_route: routeId, p_weekdays: [...weekdays] });
    if (error) return { problem: error.hint === "empty" || error.hint === "closed" ? `${error.message}.` : "That didn't save. Try again." };
    return { left: typeof data === "number" ? data : 0 };
  } catch {
    return { problem: "You're offline. That wasn't saved." };
  }
}
