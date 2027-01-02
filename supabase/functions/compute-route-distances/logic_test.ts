import { assertEquals } from "jsr:@std/assert@1";
import {
  chunkCoordinates,
  canEstimate,
  defaultServiceDates,
  estimateRoute,
  isPlaceholderCoordinate,
  isStale,
  measureRoute,
  partitionStops,
  PLACEHOLDER_LAT,
  PLACEHOLDER_LNG,
} from "./logic.ts";
import type { LonLat, ResolvedStop, StopInput } from "./types.ts";

/** SYNTHETIC TEST DATA. Coordinates in this file are invented fixtures. */
const LABEL = "SYNTHETIC TEST DATA";

const depot = { label: LABEL, lat: 10.25, lng: 20.5 };

function resolved(partial: Partial<StopInput> & Pick<StopInput, "id" | "kind"> & { lat: number; lng: number }): ResolvedStop {
  return { ...stop(partial), lat: partial.lat, lng: partial.lng };
}

function stop(partial: Partial<StopInput> & Pick<StopInput, "id" | "kind">): StopInput {
  return {
    driverId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    serviceDate: "2026-07-03",
    seq: 1,
    lat: 11,
    lng: 21,
    retailerId: null,
    completedAt: "2026-07-03T16:00:00Z",
    updatedAt: "2026-07-03T16:00:00Z",
    coordSource: null,
    ...partial,
  };
}

Deno.test("placeholder constant is the migration 0005 fallback", () => {
  assertEquals(depot.label, "SYNTHETIC TEST DATA");
  // Locks the named constant to coalesce(..., 33.73) and coalesce(..., -117.87)
  // in supabase/migrations/0005_dispatch_bags.sql. Not a depot.
  assertEquals(PLACEHOLDER_LAT, 33.73);
  assertEquals(PLACEHOLDER_LNG, -117.87);
  assertEquals(isPlaceholderCoordinate(PLACEHOLDER_LAT, PLACEHOLDER_LNG), true);
  assertEquals(isPlaceholderCoordinate(PLACEHOLDER_LAT, 20.5), false);
});

Deno.test("chunking overlaps at 25 coordinates and keeps depot start and end", async () => {
  assertEquals(depot.label, "SYNTHETIC TEST DATA");
  const stops: StopInput[] = [];
  for (let i = 0; i < 34; i++) {
    stops.push(stop({
      id: `stop-${String(i).padStart(2, "0")}`,
      kind: i < 26 ? "laundry_pickup" : "retail_store_pickup",
      seq: i + 1,
      lat: 11 + i * 0.01,
      lng: 21 + i * 0.01,
      completedAt: `2026-07-03T${String(10 + Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00Z`,
    }));
  }
  const calls: LonLat[][] = [];
  const part = partitionStops(stops, new Map());
  assertEquals(part.excluded, 0);
  assertEquals(part.included.length, 34);

  const directions = (coords: LonLat[]) => {
    calls.push(coords);
    return Promise.resolve({
      ok: true as const,
      legs: coords.slice(1).map(() => ({ distance: 100, duration: 10 })),
    });
  };
  const combined = await measureRoute(
    { lat: depot.lat, lng: depot.lng },
    part.included,
    "combined",
    directions,
  );
  const laundry = await measureRoute(
    { lat: depot.lat, lng: depot.lng },
    part.included.filter((row) => row.kind === "laundry_pickup"),
    "laundry",
    directions,
  );
  const retail = await measureRoute(
    { lat: depot.lat, lng: depot.lng },
    part.included.filter((row) => row.kind === "retail_store_pickup"),
    "retail",
    directions,
  );

  assertEquals(combined.ok, true);
  assertEquals(laundry.ok, true);
  assertEquals(retail.ok, true);
  if (!combined.ok || !laundry.ok || !retail.ok) return;
  assertEquals(combined.meters, 3500);
  assertEquals(laundry.meters, 2700);
  assertEquals(retail.meters, 900);
  assertEquals(combined.legs.length, 35);
  assertEquals(combined.legs[0]?.fromStopId, null);
  assertEquals(combined.legs[0]?.toStopId, "stop-00");
  assertEquals(combined.legs[34]?.toStopId, null);

  const combinedCalls = calls.slice(0, 2);
  const laundryCalls = calls.slice(2, 4);
  const retailCalls = calls.slice(4);
  for (const call of calls) assertEquals(call.length <= 25, true);
  assertEquals(combinedCalls.length, 2);
  assertEquals(laundryCalls.length, 2);
  assertEquals(retailCalls.length, 1);
  assertEquals(stitch(combinedCalls)[0], { lat: depot.lat, lng: depot.lng });
  assertEquals(stitch(combinedCalls).at(-1), { lat: depot.lat, lng: depot.lng });
  assertEquals(stitch(laundryCalls)[0], { lat: depot.lat, lng: depot.lng });
  assertEquals(stitch(laundryCalls).at(-1), { lat: depot.lat, lng: depot.lng });
  assertEquals(retailCalls[0]?.[0], { lat: depot.lat, lng: depot.lng });
  assertEquals(retailCalls[0]?.at(-1), { lat: depot.lat, lng: depot.lng });
  assertEquals(stitch(combinedCalls).length, 36);
});

Deno.test("chunks overlap the previous endpoint", () => {
  const points = [1, 2, 3, 4, 5, 6, 7];
  assertEquals(chunkCoordinates(points, 3), [[1, 2, 3], [3, 4, 5], [5, 6, 7]]);
});

Deno.test("excluded coordinates are counted once", () => {
  assertEquals(depot.label, "SYNTHETIC TEST DATA");
  const retailer = new Map([["target", { lat: 12.5, lng: 22.5 }]]);
  const part = partitionStops([
    stop({ id: "real", kind: "laundry_pickup", seq: 1, lat: 11.1, lng: 21.1, completedAt: "2026-07-03T15:00:00Z" }),
    stop({ id: "null-lat", kind: "laundry_pickup", seq: 2, lat: null, lng: 21.2, completedAt: "2026-07-03T15:01:00Z" }),
    stop({ id: "sentinel", kind: "laundry_return", seq: 3, lat: PLACEHOLDER_LAT, lng: PLACEHOLDER_LNG, completedAt: "2026-07-03T15:02:00Z" }),
    stop({ id: "lat-only", kind: "laundry_pickup", seq: 4, lat: PLACEHOLDER_LAT, lng: 21.4, completedAt: "2026-07-03T15:03:00Z" }),
    stop({ id: "store-null", kind: "retail_store_pickup", seq: 5, lat: null, lng: null, retailerId: "target", completedAt: "2026-07-03T15:04:00Z" }),
    stop({ id: "store-sentinel", kind: "retail_store_pickup", seq: 6, lat: PLACEHOLDER_LAT, lng: PLACEHOLDER_LNG, retailerId: "target", completedAt: "2026-07-03T15:05:00Z" }),
    stop({ id: "store-missing", kind: "retail_store_pickup", seq: 7, lat: PLACEHOLDER_LAT, lng: PLACEHOLDER_LNG, retailerId: "unknown", completedAt: "2026-07-03T15:06:00Z" }),
    stop({ id: "drop-sentinel", kind: "retail_dropoff", seq: 8, lat: PLACEHOLDER_LAT, lng: PLACEHOLDER_LNG, completedAt: "2026-07-03T15:07:00Z" }),
    stop({ id: "legacy", kind: "retail_store_pickup", seq: 9, lat: 11.9, lng: 21.9, retailerId: "target", coordSource: "legacy_default", completedAt: "2026-07-03T15:08:00Z" }),
    stop({ id: "legacy-laundry", kind: "laundry_pickup", seq: 10, lat: 11.8, lng: 21.8, coordSource: "legacy_default", completedAt: "2026-07-03T15:09:00Z" }),
  ], retailer);
  assertEquals(part.excluded, 6);
  assertEquals(part.included.map((row) => row.id), ["real", "lat-only", "store-null", "store-sentinel"]);
  assertEquals(part.included[2], { ...part.included[2]!, lat: 12.5, lng: 22.5 });
  assertEquals(part.included[3]?.lat, 12.5);
});

Deno.test("completion time orders stops and seq breaks ties", () => {
  const part = partitionStops([
    stop({ id: "later", kind: "laundry_pickup", seq: 1, completedAt: "2026-07-03T18:00:00Z", lat: 11.2, lng: 21.2 }),
    stop({ id: "tie-high", kind: "laundry_return", seq: 5, completedAt: "2026-07-03T17:00:00Z", lat: 11.3, lng: 21.3 }),
    stop({ id: "tie-low", kind: "retail_dropoff", seq: 2, completedAt: "2026-07-03T17:00:00Z", lat: 11.4, lng: 21.4 }),
    stop({ id: "missing-time", kind: "laundry_pickup", seq: 1, completedAt: null, lat: 11.5, lng: 21.5 }),
  ], new Map());
  assertEquals(part.included.map((row) => row.id), ["tie-low", "tie-high", "later", "missing-time"]);
});

Deno.test("empty legs follow laundry loaded at the depot and retail loaded at the store", async () => {
  assertEquals(depot.label, "SYNTHETIC TEST DATA");
  const calls: LonLat[][] = [];
  const directions = (coords: LonLat[]) => {
    calls.push(coords);
    return Promise.resolve({
      ok: true as const,
      legs: coords.slice(1).map(() => ({ distance: 50, duration: 5 })),
    });
  };
  const point = { lat: depot.lat, lng: depot.lng };
  const pickup = await measureRoute(point, [
    resolved({ id: "pu", kind: "laundry_pickup", lat: 11.1, lng: 21.1 }),
  ], "laundry", directions);
  const ret = await measureRoute(point, [
    resolved({ id: "ret", kind: "laundry_return", lat: 11.2, lng: 21.2 }),
  ], "laundry", directions);
  const retail = await measureRoute(point, [
    resolved({ id: "store", kind: "retail_store_pickup", seq: 1, lat: 11.3, lng: 21.3, completedAt: "2026-07-03T16:00:00Z" }),
    resolved({ id: "drop", kind: "retail_dropoff", seq: 2, lat: 11.4, lng: 21.4, completedAt: "2026-07-03T17:00:00Z" }),
  ], "retail", directions);
  assertEquals(pickup.ok && pickup.legs.map((leg) => leg.isEmptyLeg), [true, false]);
  assertEquals(ret.ok && ret.legs.map((leg) => leg.isEmptyLeg), [false, true]);
  assertEquals(retail.ok && retail.legs.map((leg) => leg.isEmptyLeg), [true, false, true]);
  assertEquals(calls[0]?.[0], point);
  assertEquals(calls[0]?.at(-1), point);
  assertEquals(calls[2]?.[0], point);
  assertEquals(calls[2]?.at(-1), point);
});

Deno.test("NoRoute and NoSegment fail the route instead of writing a zero", async () => {
  const point = { lat: depot.lat, lng: depot.lng };
  const stops = [resolved({ id: "a", kind: "laundry_pickup", lat: 11.1, lng: 21.1 })];
  const noRoute = await measureRoute(point, stops, "combined", () =>
    Promise.resolve({ ok: false, code: "NoRoute", message: "No route" }));
  const noSegment = await measureRoute(point, stops, "combined", () =>
    Promise.resolve({ ok: false, code: "NoSegment", message: "No segment" }));
  assertEquals(noRoute, { ok: false, code: "NoRoute" });
  assertEquals(noSegment, { ok: false, code: "NoSegment" });
  const empty = await measureRoute(point, [], "retail", () => {
    throw new Error("empty route must not call directions");
  });
  assertEquals(empty, { ok: true, meters: 0, legs: [] });
});

Deno.test("a failed status or a newer stop or depot is stale", () => {
  const fresh = {
    force: false,
    computedAt: "2026-07-03T20:00:00Z",
    status: "ok",
    stopsUpdatedAt: "2026-07-03T18:00:00Z",
    depotUpdatedAt: "2026-07-01T00:00:00Z",
  };
  assertEquals(isStale(fresh), false);
  assertEquals(isStale({ ...fresh, force: true }), true);
  assertEquals(isStale({ ...fresh, status: "failed" }), true);
  assertEquals(isStale({ ...fresh, status: "estimated" }), true);
  assertEquals(isStale({ ...fresh, computedAt: null }), true);
  assertEquals(isStale({ ...fresh, stopsUpdatedAt: "2026-07-03T21:00:00Z" }), true);
  assertEquals(isStale({ ...fresh, depotUpdatedAt: "2026-07-04T00:00:00Z" }), true);
});

Deno.test("default dates are today in America/Los_Angeles and the week before", () => {
  assertEquals(defaultServiceDates(new Date("2026-07-04T06:30:00Z")), ["2026-06-26", "2026-06-27", "2026-06-28", "2026-06-29", "2026-06-30", "2026-07-01", "2026-07-02", "2026-07-03"]);
  assertEquals(defaultServiceDates(new Date("2026-01-15T07:30:00Z")).slice(-2), ["2026-01-13", "2026-01-14"]);
});

function stitch(calls: LonLat[][]): LonLat[] {
  const full: LonLat[] = [];
  for (const call of calls) {
    full.push(...(full.length === 0 ? call : call.slice(1)));
  }
  return full;
}

Deno.test("an estimate is the straight line out and back, times 1.3", () => {
  // One degree of latitude is 111,195 m on a sphere of this size.
  assertEquals(estimateRoute({ lat: 33, lng: -118 }, [{ lat: 34, lng: -118 }]), Math.round(2 * 111195.08 * 1.3));
  assertEquals(estimateRoute({ lat: 33, lng: -118 }, []), 0);
});

Deno.test("no road is not something to guess at", () => {
  for (const code of ["NoRoute", "NoSegment", "InvalidInput"]) assertEquals(canEstimate(code), false);
  for (const code of ["error", "no_token", "invalid_leg"]) assertEquals(canEstimate(code), true);
});
