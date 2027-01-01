import {
  defaultServiceDates,
  hashRoute,
  isStale,
  LAUNDRY_KINDS,
  measureRoute,
  partitionStops,
  RETAIL_KINDS,
} from "./logic.ts";
import { DISTANCE_PROVIDER, type ComputeBody, type DayWrite, type DepotRow, type DirectionsResult, type DistanceStore, type LonLat, type ResolvedStop, type StopInput } from "./types.ts";

export type DayOutcome = {
  driverId: string;
  serviceDate: string;
  action: "computed" | "skipped";
  status?: "ok" | "partial" | "failed";
  stopsExcluded?: number;
  stopsWithCoords?: number;
  stopsTotal?: number;
  error?: string | null;
};

export type ComputeResult =
  | { ok: false; code: "depot_not_configured" | "mapbox_token_missing" }
  | { ok: true; depotId: string; serviceDates: string[]; days: DayOutcome[] };

function depotReady(depot: DepotRow | null): depot is DepotRow & { lat: number; lng: number } {
  return !!depot
    && !depot.isPlaceholder
    && typeof depot.lat === "number"
    && typeof depot.lng === "number"
    && Number.isFinite(depot.lat)
    && Number.isFinite(depot.lng);
}

function groupKey(driverId: string, serviceDate: string): string {
  return `${driverId}\0${serviceDate}`;
}

function groupStops(stops: readonly StopInput[]): Map<string, StopInput[]> {
  const groups = new Map<string, StopInput[]>();
  for (const stop of stops) {
    const key = groupKey(stop.driverId, stop.serviceDate);
    const list = groups.get(key);
    if (list) list.push(stop);
    else groups.set(key, [stop]);
  }
  return groups;
}

function latestUpdate(stops: readonly StopInput[]): string | null {
  let best = Number.NEGATIVE_INFINITY;
  let iso: string | null = null;
  for (const stop of stops) {
    const parsed = Date.parse(stop.updatedAt);
    if (!Number.isNaN(parsed) && parsed > best) {
      best = parsed;
      iso = stop.updatedAt;
    }
  }
  return iso;
}

async function buildDay(input: {
  driverId: string;
  serviceDate: string;
  depot: LonLat;
  included: ResolvedStop[];
  excluded: number;
  total: number;
  computedAt: string;
  directions: (coords: LonLat[]) => Promise<DirectionsResult>;
}): Promise<DayWrite> {
  const stopsHash = await hashRoute(input.depot, input.included);
  const base = {
    driverId: input.driverId,
    serviceDate: input.serviceDate,
    stopsWithCoords: input.included.length,
    stopsTotal: input.total,
    stopsExcluded: input.excluded,
    provider: DISTANCE_PROVIDER,
    computedAt: input.computedAt,
    depotLat: input.depot.lat,
    depotLng: input.depot.lng,
    stopsHash,
  };
  const fail = (code: string): DayWrite => ({
    ...base,
    status: "failed",
    error: code,
    combinedM: null,
    laundryM: null,
    retailM: null,
    legs: [],
  });

  const combined = await measureRoute(input.depot, input.included, "combined", input.directions);
  if (!combined.ok) return fail(`combined:${combined.code}`);
  const laundry = await measureRoute(
    input.depot,
    input.included.filter((stop) => LAUNDRY_KINDS.has(stop.kind)),
    "laundry",
    input.directions,
  );
  if (!laundry.ok) return fail(`laundry:${laundry.code}`);
  const retail = await measureRoute(
    input.depot,
    input.included.filter((stop) => RETAIL_KINDS.has(stop.kind)),
    "retail",
    input.directions,
  );
  if (!retail.ok) return fail(`retail:${retail.code}`);
  return {
    ...base,
    status: input.excluded > 0 ? "partial" : "ok",
    error: null,
    combinedM: combined.meters,
    laundryM: laundry.meters,
    retailM: retail.meters,
    legs: [...combined.legs, ...laundry.legs, ...retail.legs],
  };
}

export async function computeRouteDistances(input: {
  body: ComputeBody;
  now: Date;
  depotId: string;
  mapboxToken: string | null;
  store: DistanceStore;
  directions: (coords: LonLat[]) => Promise<DirectionsResult>;
}): Promise<ComputeResult> {
  const depot = await input.store.readDepot(input.depotId);
  if (!depotReady(depot)) return { ok: false, code: "depot_not_configured" };

  const serviceDates = input.body.serviceDate ? [input.body.serviceDate] : defaultServiceDates(input.now);
  const driverId = input.body.driverId ?? null;
  const scope = { serviceDates, driverId };
  const [stops, retailers, existing] = await Promise.all([
    input.store.readCompletedStops(scope),
    input.store.readRetailers(),
    input.store.readExisting(scope),
  ]);
  const retailerMap = new Map(retailers.map((row) => [row.retailerId, { lat: row.lat, lng: row.lng }]));
  const existingMap = new Map(existing.map((row) => [groupKey(row.driverId, row.serviceDate), row]));
  const groups = groupStops(stops);

  const days: DayOutcome[] = [];
  const pending: { driverId: string; serviceDate: string; stops: StopInput[] }[] = [];
  for (const key of [...groups.keys()].sort()) {
    const group = groups.get(key)!;
    const rowDriver = group[0]!.driverId;
    const serviceDate = group[0]!.serviceDate;
    const prior = existingMap.get(key) ?? null;
    const stale = isStale({
      force: input.body.force === true,
      computedAt: prior?.computedAt ?? null,
      status: prior?.status ?? null,
      stopsUpdatedAt: latestUpdate(group),
      depotUpdatedAt: depot.updatedAt,
    });
    if (!stale) {
      days.push({ driverId: rowDriver, serviceDate, action: "skipped" });
      continue;
    }
    pending.push({ driverId: rowDriver, serviceDate, stops: group });
  }

  const planned = pending.map((item) => ({ ...item, part: partitionStops(item.stops, retailerMap) }));
  if (planned.some((item) => item.part.included.length > 0) && !input.mapboxToken) {
    return { ok: false, code: "mapbox_token_missing" };
  }

  for (const item of planned) {
    const write = await buildDay({
      driverId: item.driverId,
      serviceDate: item.serviceDate,
      depot: { lat: depot.lat, lng: depot.lng },
      included: item.part.included,
      excluded: item.part.excluded,
      total: item.stops.length,
      computedAt: input.now.toISOString(),
      directions: input.directions,
    });
    await input.store.writeDay(write);
    days.push({
      driverId: item.driverId,
      serviceDate: item.serviceDate,
      action: "computed",
      status: write.status,
      stopsExcluded: write.stopsExcluded,
      stopsWithCoords: write.stopsWithCoords,
      stopsTotal: write.stopsTotal,
      error: write.error,
    });
  }

  days.sort((a, b) => a.serviceDate.localeCompare(b.serviceDate) || a.driverId.localeCompare(b.driverId));
  return { ok: true, depotId: input.depotId, serviceDates, days };
}
