import { supabase } from "@/lib/supabase";

export interface RouteOffer {
  id: string;
  laundryPickups: number;
  laundryReturns: number;
  storePickups: number;
  storeDrops: number;
  bags: number;
  cities: string[];
  /** Null when it wasn't worked out. */
  addedMinutes: number | null;
  addedMiles: number | null;
  /** Null until Rapidual sets what a group of stops pays. */
  payCents: number | null;
  secondsLeft: number;
  /** On this phone's clock. */
  endsAt: number;
}

const whole = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** Null when there isn't one, or it can't be read. A driver never decides on half a card. */
export function readRouteOffer(data: unknown, now = Date.now()): RouteOffer | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const r = data as Record<string, unknown>;
  const [laundryPickups, laundryReturns, storePickups, storeDrops, bags, secondsLeft] =
    [r.laundry_pickups, r.laundry_returns, r.store_pickups, r.store_drops, r.bags, r.seconds_left].map(whole);
  if (typeof r.id !== "string" || laundryPickups == null || laundryReturns == null || storePickups == null || storeDrops == null || bags == null || !secondsLeft) return null;
  if (laundryPickups + laundryReturns + storePickups + storeDrops === 0) return null;
  const meters = whole(r.added_meters);
  return {
    id: r.id, laundryPickups, laundryReturns, storePickups, storeDrops, bags, secondsLeft, endsAt: now + secondsLeft * 1000,
    cities: Array.isArray(r.cities) ? r.cities.filter((c): c is string => typeof c === "string") : [],
    addedMinutes: whole(r.added_minutes), addedMiles: meters === null ? null : meters / 1609.344, payCents: whole(r.pay_cents),
  };
}

/** Undefined when it couldn't be asked. What's on screen stays. */
export async function loadRouteOffer(): Promise<RouteOffer | null | undefined> {
  try {
    const { data, error } = await supabase.rpc("my_route_offer");
    return error ? undefined : readRouteOffer(data);
  } catch {
    return undefined;
  }
}

export async function answerRouteOffer(id: string, accept: boolean): Promise<"ok" | "gone" | "offline" | "failed"> {
  try {
    const { data, error } = await supabase.rpc("answer_route_offer", { p_offer: id, p_accept: accept });
    if (error) return "failed";
    const r = (data ?? {}) as { ok?: unknown; reason?: unknown };
    return r.ok === true ? "ok" : r.reason === "offline" ? "offline" : "gone";
  } catch {
    return "failed";
  }
}
