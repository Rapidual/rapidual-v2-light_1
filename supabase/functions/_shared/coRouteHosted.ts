import {
  applyCoRouteWindows,
  coRouteSettingsFrom,
  type CoRouteHeld,
  type CoRouteSettings,
  type RoutingStop,
  type StoreSchedule,
} from "../../../packages/routing/src/index.ts";

/** Runtime shape only. A structural Supabase client type makes deno check recurse. */
interface HostedClient {
  // deno-lint-ignore no-explicit-any
  from: (table: string) => any;
}

export async function loadCoRouteSettings(client: HostedClient): Promise<CoRouteSettings> {
  const { data, error } = await client.from("app_settings").select("value").eq("key", "routing_coroute").maybeSingle();
  if (error) return coRouteSettingsFrom(null);
  return coRouteSettingsFrom(data?.value ?? null);
}

function storeIdsOf(stops: RoutingStop[]): string[] {
  return [...new Set(stops.flatMap((stop) => (stop.storeId ? [stop.storeId] : [])))];
}

export async function loadStoreSchedules(client: HostedClient, stops: RoutingStop[]): Promise<StoreSchedule[]> {
  const ids = storeIdsOf(stops);
  if (ids.length === 0) return [];
  const [hoursRes, closedRes] = await Promise.all([
    client.from("store_hours").select("store_id,weekday,opens,closes").in("store_id", ids),
    client.from("store_closed_days").select("store_id,day").in("store_id", ids),
  ]);
  if (hoursRes.error || closedRes.error) return [];
  const byStore = new Map<string, StoreSchedule>();
  for (const id of ids) byStore.set(id, { storeId: id, hours: [], closedDays: [] });
  for (const row of hoursRes.data ?? []) {
    const storeId = typeof row.store_id === "string" ? row.store_id : null;
    const weekday = typeof row.weekday === "number" ? row.weekday : Number(row.weekday);
    const opens = typeof row.opens === "string" ? row.opens : null;
    const closes = typeof row.closes === "string" ? row.closes : null;
    if (!storeId || !opens || !closes || !Number.isFinite(weekday)) continue;
    byStore.get(storeId)?.hours.push({ weekday, opens, closes });
  }
  for (const row of closedRes.data ?? []) {
    const storeId = typeof row.store_id === "string" ? row.store_id : null;
    const day = typeof row.day === "string" ? row.day.slice(0, 10) : null;
    if (!storeId || !day) continue;
    byStore.get(storeId)?.closedDays?.push(day);
  }
  return [...byStore.values()];
}

export async function attachHostedPackReady(
  client: HostedClient,
  stops: RoutingStop[],
): Promise<RoutingStop[]> {
  const orderIds = [...new Set(stops.flatMap((stop) => (
    stop.kind === "retail_store_pickup" && stop.shopOrderId && stop.storeId ? [stop.shopOrderId] : []
  )))];
  if (orderIds.length === 0) return stops;
  const { data, error } = await client
    .from("shop_order_stores")
    .select("order_id,store_id,answered_at,state")
    .in("order_id", orderIds);
  if (error || !data) return stops;
  const confirmed = new Map<string, string>();
  for (const row of data) {
    if (row.state !== "confirmed") continue;
    if (typeof row.order_id !== "string" || typeof row.store_id !== "string") continue;
    if (typeof row.answered_at !== "string") continue;
    confirmed.set(`${row.order_id}:${row.store_id}`, row.answered_at);
  }
  return stops.map((stop) => {
    if (stop.kind !== "retail_store_pickup" || !stop.shopOrderId || !stop.storeId || stop.confirmedAt) return stop;
    const answered = confirmed.get(`${stop.shopOrderId}:${stop.storeId}`);
    return answered ? { ...stop, confirmedAt: answered } : stop;
  });
}

export async function prepareHostedCoRoute(
  client: HostedClient,
  stops: RoutingStop[],
  serviceDate: string,
  settings: CoRouteSettings,
): Promise<{ stops: RoutingStop[]; held: CoRouteHeld[] }> {
  const withPack = await attachHostedPackReady(client, stops);
  const stores = await loadStoreSchedules(client, withPack);
  return applyCoRouteWindows(withPack, { serviceDate, settings, stores });
}

/** Tighten windows for a live reoptimize without dropping stops already on the van. */
export async function applyHostedCoRouteWindows(
  client: HostedClient,
  stops: RoutingStop[],
  serviceDate: string,
  settings: CoRouteSettings,
): Promise<RoutingStop[]> {
  const withPack = await attachHostedPackReady(client, stops);
  const stores = await loadStoreSchedules(client, withPack);
  const prepared = applyCoRouteWindows(withPack, { serviceDate, settings, stores });
  const held = new Set(prepared.held.map((row) => row.stopId));
  const byId = new Map(prepared.stops.map((stop) => [stop.id, stop]));
  return withPack.map((stop) => byId.get(stop.id) ?? (held.has(stop.id) ? { ...stop, storeClosed: true, windowEndMin: stop.windowEndMin ?? 0 } : stop));
}
