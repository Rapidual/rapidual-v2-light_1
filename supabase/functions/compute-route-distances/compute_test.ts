import { assertEquals } from "jsr:@std/assert@1";
import { computeRouteDistances } from "./compute.ts";
import { PLACEHOLDER_LAT, PLACEHOLDER_LNG } from "./logic.ts";
import type { DayWrite, DepotRow, DirectionsResult, DistanceStore, ExistingDistance, LonLat, RetailerRow, StopInput } from "./types.ts";

/** SYNTHETIC TEST DATA. Coordinates in this file are invented fixtures. */
const LABEL = "SYNTHETIC TEST DATA";
const DRIVER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DEPOT: DepotRow = { lat: 10.25, lng: 20.5, isPlaceholder: false, updatedAt: "2026-07-01T00:00:00Z" };

function stop(partial: Partial<StopInput> & Pick<StopInput, "id" | "kind">): StopInput {
  return {
    driverId: DRIVER,
    serviceDate: "2026-07-03",
    seq: 1,
    lat: 11.1,
    lng: 21.1,
    retailerId: null,
    completedAt: "2026-07-03T16:00:00Z",
    updatedAt: "2026-07-03T16:00:00Z",
    coordSource: null,
    ...partial,
  };
}

function memory(seed: {
  depot?: DepotRow | null;
  stops?: StopInput[];
  retailers?: RetailerRow[];
  existing?: ExistingDistance[];
}) {
  const writes: DayWrite[] = [];
  const reads: { serviceDates: string[]; driverId: string | null }[] = [];
  const store: DistanceStore = {
    readDepot: () => Promise.resolve(seed.depot === undefined ? DEPOT : seed.depot),
    readRetailers: () => Promise.resolve(seed.retailers ?? []),
    readCompletedStops: (args) => {
      reads.push(args);
      return Promise.resolve(seed.stops ?? []);
    },
    readExisting: () => Promise.resolve(seed.existing ?? []),
    writeDay: (day) => {
      writes.push(day);
      return Promise.resolve();
    },
  };
  return { store, writes, reads };
}

function okDirections(coords: LonLat[]): Promise<DirectionsResult> {
  return Promise.resolve({
    ok: true,
    legs: coords.slice(1).map(() => ({ distance: 100, duration: 10 })),
  });
}

Deno.test("a missing, empty, or temporary depot writes nothing", async () => {
  assertEquals(LABEL, "SYNTHETIC TEST DATA");
  for (const depot of [
    null,
    { ...DEPOT, lat: null, lng: null },
    { ...DEPOT, isPlaceholder: true },
  ]) {
    const world = memory({ depot, stops: [stop({ id: "a", kind: "laundry_pickup" })] });
    let called = false;
    const result = await computeRouteDistances({
      body: { serviceDate: "2026-07-03", force: true },
      now: new Date("2026-07-04T00:00:00Z"),
      depotId: "washhq",
      mapboxToken: "sk.test-token",
      store: world.store,
      directions: () => {
        called = true;
        return okDirections([]);
      },
    });
    assertEquals(result, { ok: false, code: "depot_not_configured" });
    assertEquals(world.writes, []);
    assertEquals(world.reads, []);
    assertEquals(called, false);
  }
});

Deno.test("NoRoute marks the day failed and does not store zero", async () => {
  const world = memory({ stops: [stop({ id: "a", kind: "laundry_pickup" })] });
  const result = await computeRouteDistances({
    body: { serviceDate: "2026-07-03", force: true },
    now: new Date("2026-07-04T00:00:00Z"),
    depotId: "washhq",
    mapboxToken: "sk.test-token",
    store: world.store,
    directions: () => Promise.resolve({ ok: false, code: "NoRoute", message: "No route" }),
  });
  assertEquals(result.ok, true);
  assertEquals(world.writes.length, 1);
  const day = world.writes[0]!;
  assertEquals(day.status, "failed");
  assertEquals(day.error, "combined:NoRoute");
  assertEquals(day.combinedM, null);
  assertEquals(day.laundryM, null);
  assertEquals(day.retailM, null);
  assertEquals(day.legs, []);
  assertEquals(day.depotLat, 10.25);
  assertEquals(day.depotLng, 20.5);
  assertEquals(day.provider, "mapbox_directions_driving");
});

Deno.test("a later route failure discards earlier measured meters", async () => {
  const world = memory({
    stops: [
      stop({ id: "laundry", kind: "laundry_pickup", seq: 1, completedAt: "2026-07-03T16:00:00Z" }),
      stop({ id: "retail", kind: "retail_dropoff", seq: 2, lat: 11.4, lng: 21.4, completedAt: "2026-07-03T17:00:00Z" }),
    ],
  });
  let n = 0;
  await computeRouteDistances({
    body: { serviceDate: "2026-07-03", force: true },
    now: new Date("2026-07-04T00:00:00Z"),
    depotId: "washhq",
    mapboxToken: "sk.test-token",
    store: world.store,
    directions: (coords) => {
      n += 1;
      if (n === 3) return Promise.resolve({ ok: false, code: "NoSegment", message: "No segment" });
      return okDirections(coords);
    },
  });
  const day = world.writes[0]!;
  assertEquals(day.status, "failed");
  assertEquals(day.error, "retail:NoSegment");
  assertEquals(day.combinedM, null);
  assertEquals(day.laundryM, null);
  assertEquals(day.retailM, null);
});

Deno.test("excluded stops are counted and the sentinel is not sent to directions", async () => {
  assertEquals(LABEL, "SYNTHETIC TEST DATA");
  const calls: LonLat[][] = [];
  const world = memory({
    retailers: [{ retailerId: "target", lat: 12.5, lng: 22.5 }],
    stops: [
      stop({ id: "keep", kind: "laundry_pickup", lat: 11.2, lng: 21.2 }),
      stop({ id: "drop", kind: "laundry_return", seq: 2, lat: PLACEHOLDER_LAT, lng: PLACEHOLDER_LNG, completedAt: "2026-07-03T17:00:00Z" }),
      stop({ id: "legacy", kind: "retail_store_pickup", seq: 3, lat: 11.8, lng: 21.8, retailerId: "target", coordSource: "legacy_default", completedAt: "2026-07-03T18:00:00Z" }),
    ],
  });
  await computeRouteDistances({
    body: { serviceDate: "2026-07-03", force: true },
    now: new Date("2026-07-04T00:00:00Z"),
    depotId: "washhq",
    mapboxToken: "sk.test-token",
    store: world.store,
    directions: (coords) => {
      calls.push(coords);
      return okDirections(coords);
    },
  });
  const day = world.writes[0]!;
  assertEquals(day.stopsExcluded, 2);
  assertEquals(day.stopsWithCoords, 1);
  assertEquals(day.stopsTotal, 3);
  assertEquals(day.status, "partial");
  const flat = calls.flat();
  assertEquals(flat.some((point) => point.lat === PLACEHOLDER_LAT && point.lng === PLACEHOLDER_LNG), false);
  assertEquals(calls[0]?.[0], { lat: 10.25, lng: 20.5 });
  assertEquals(calls[0]?.at(-1), { lat: 10.25, lng: 20.5 });
});

Deno.test("a missing token writes nothing when a route needs directions", async () => {
  const world = memory({ stops: [stop({ id: "a", kind: "laundry_pickup" })] });
  const result = await computeRouteDistances({
    body: { serviceDate: "2026-07-03" },
    now: new Date("2026-07-04T00:00:00Z"),
    depotId: "washhq",
    mapboxToken: null,
    store: world.store,
    directions: () => Promise.reject(new Error("must not call")),
  });
  assertEquals(result, { ok: false, code: "mapbox_token_missing" });
  assertEquals(world.writes, []);
});

Deno.test("fresh days are skipped unless force, stops, depot, or a failure say otherwise", async () => {
  const stops = [stop({ id: "a", kind: "laundry_pickup", updatedAt: "2026-07-03T18:00:00Z" })];
  const existing: ExistingDistance[] = [{
    driverId: DRIVER,
    serviceDate: "2026-07-03",
    computedAt: "2026-07-03T19:00:00Z",
    status: "ok",
  }];
  const fresh = memory({ stops, existing });
  const skipped = await computeRouteDistances({
    body: { serviceDate: "2026-07-03" },
    now: new Date("2026-07-04T00:00:00Z"),
    depotId: "washhq",
    mapboxToken: "sk.test-token",
    store: fresh.store,
    directions: okDirections,
  });
  assertEquals(fresh.writes, []);
  assertEquals(skipped.ok && skipped.days[0]?.action, "skipped");

  const forced = memory({ stops, existing });
  await computeRouteDistances({
    body: { serviceDate: "2026-07-03", force: true },
    now: new Date("2026-07-04T00:00:00Z"),
    depotId: "washhq",
    mapboxToken: "sk.test-token",
    store: forced.store,
    directions: okDirections,
  });
  assertEquals(forced.writes.length, 1);

  const moved = memory({
    stops: [stop({ id: "a", kind: "laundry_pickup", updatedAt: "2026-07-03T20:00:00Z" })],
    existing,
  });
  await computeRouteDistances({
    body: { serviceDate: "2026-07-03" },
    now: new Date("2026-07-04T00:00:00Z"),
    depotId: "washhq",
    mapboxToken: "sk.test-token",
    store: moved.store,
    directions: okDirections,
  });
  assertEquals(moved.writes.length, 1);

  const depotMoved = memory({
    depot: { ...DEPOT, updatedAt: "2026-07-03T21:00:00Z" },
    stops,
    existing,
  });
  await computeRouteDistances({
    body: { serviceDate: "2026-07-03" },
    now: new Date("2026-07-04T00:00:00Z"),
    depotId: "washhq",
    mapboxToken: "sk.test-token",
    store: depotMoved.store,
    directions: okDirections,
  });
  assertEquals(depotMoved.writes.length, 1);

  const failed = memory({
    stops,
    existing: [{ ...existing[0]!, status: "failed", computedAt: "2026-07-03T22:00:00Z" }],
  });
  await computeRouteDistances({
    body: { serviceDate: "2026-07-03" },
    now: new Date("2026-07-04T00:00:00Z"),
    depotId: "washhq",
    mapboxToken: "sk.test-token",
    store: failed.store,
    directions: okDirections,
  });
  assertEquals(failed.writes.length, 1);
});

Deno.test("the default window is yesterday and today and a driver filter is passed through", async () => {
  const world = memory({ stops: [] });
  const result = await computeRouteDistances({
    body: { driverId: DRIVER },
    now: new Date("2026-07-04T06:30:00Z"),
    depotId: "washhq",
    mapboxToken: null,
    store: world.store,
    directions: () => Promise.reject(new Error("must not call")),
  });
  assertEquals(result.ok && result.serviceDates, ["2026-07-02", "2026-07-03"]);
  assertEquals(world.reads[0], { serviceDates: ["2026-07-02", "2026-07-03"], driverId: DRIVER });
  assertEquals(world.writes, []);
});
