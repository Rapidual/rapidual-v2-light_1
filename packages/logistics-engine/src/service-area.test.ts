import { describe, expect, it } from "vitest";
import {
  isInsideServiceArea,
  isRoutableCoordinate,
  OC_SERVICE_AREA_BBOX,
  optimizeManifest,
  type SequenceStop,
  type ServiceAreaBBox,
} from "./index";

/**
 * Census internal points, not hand-placed city centers.
 * Orange County envelope: TIGER/Line 2026 tl_2026_us_county.zip, GEOID 06059,
 * retrieved 2026-12-11. See OC_SERVICE_AREA_BBOX.
 * Irvine 92618: Census 2026 Gazetteer ZCTA internal point (INTPTLAT/INTPTLONG),
 * https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2026_Gazetteer/2026_Gaz_zcta_national.zip
 * file dated 2026-09-08, GEOID 92618.
 * Los Angeles County GEOID 06037 and San Diego County GEOID 06073 internal
 * points are INTPTLAT/INTPTLON from the same TIGER/Line 2026 county file.
 */
const IRVINE_92618 = { lat: 33.667307, lng: -117.73358 };
const LOS_ANGELES_COUNTY = { lat: 34.1963983, lng: -118.2618616 };
const SAN_DIEGO_COUNTY = { lat: 33.019342, lng: -116.7698365 };

const box = OC_SERVICE_AREA_BBOX;
const EPS = 1e-6;
const midLat = (box.minLat + box.maxLat) / 2;
const midLng = (box.minLng + box.maxLng) / 2;

function stop(id: string, lat: number, lng: number, over: Partial<SequenceStop> = {}): SequenceStop {
  return { id, kind: "laundry_pickup", lat, lng, units: 1, ...over };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("Orange County service area", () => {
  it("uses the Census envelope, inclusive of the four corners", () => {
    expect(box).toEqual({
      minLat: 33.333992,
      maxLat: 33.947636,
      minLng: -118.147806,
      maxLng: -117.412987,
    });
    const corners = [
      { lat: box.minLat, lng: box.minLng },
      { lat: box.minLat, lng: box.maxLng },
      { lat: box.maxLat, lng: box.minLng },
      { lat: box.maxLat, lng: box.maxLng },
    ];
    for (const corner of corners) {
      expect(isInsideServiceArea(corner.lat, corner.lng), `${corner.lat},${corner.lng}`).toBe(true);
      const route = optimizeManifest({ depot: IRVINE_92618, stops: [stop("corner", corner.lat, corner.lng)] });
      expect(route.sequence.map((s) => s.id)).toEqual(["corner"]);
      expect(route.violations).toEqual([]);
      expect(route.depot).toEqual({ start: IRVINE_92618, end: IRVINE_92618 });
    }
  });

  it("keeps a point just inside each edge and rejects a point just outside it", () => {
    const edges: { name: string; inside: { lat: number; lng: number }; outside: { lat: number; lng: number } }[] = [
      { name: "south", inside: { lat: box.minLat + EPS, lng: midLng }, outside: { lat: box.minLat - EPS, lng: midLng } },
      { name: "north", inside: { lat: box.maxLat - EPS, lng: midLng }, outside: { lat: box.maxLat + EPS, lng: midLng } },
      { name: "west", inside: { lat: midLat, lng: box.minLng + EPS }, outside: { lat: midLat, lng: box.minLng - EPS } },
      { name: "east", inside: { lat: midLat, lng: box.maxLng - EPS }, outside: { lat: midLat, lng: box.maxLng + EPS } },
    ];
    for (const edge of edges) {
      expect(isInsideServiceArea(edge.inside.lat, edge.inside.lng), edge.name).toBe(true);
      expect(isInsideServiceArea(edge.outside.lat, edge.outside.lng), edge.name).toBe(false);
      const kept = optimizeManifest({ depot: IRVINE_92618, stops: [stop(edge.name, edge.inside.lat, edge.inside.lng)] });
      expect(kept.sequence.map((s) => s.id), edge.name).toEqual([edge.name]);
      expect(kept.violations, edge.name).toEqual([]);
      const dropped = optimizeManifest({
        depot: IRVINE_92618,
        stops: [stop("in", IRVINE_92618.lat, IRVINE_92618.lng), stop(edge.name, edge.outside.lat, edge.outside.lng)],
      });
      expect(dropped.sequence.map((s) => s.id), edge.name).toEqual(["in"]);
      expect(dropped.feasible, edge.name).toBe(true);
      expect(dropped.violations, edge.name).toEqual([
        {
          code: "outside_service_area",
          severity: "warning",
          stopId: edge.name,
          lat: edge.outside.lat,
          lng: edge.outside.lng,
          message: `Stop ${edge.name} is outside the service area`,
        },
      ]);
      expect(dropped.excluded, edge.name).toEqual([
        {
          id: edge.name,
          reason: "outside_service_area",
          windowStart: null,
          windowEnd: null,
          serviceMinutes: 4,
          eta: null,
        },
      ]);
      expect(dropped.distanceMiles, edge.name).toBe(
        optimizeManifest({ depot: IRVINE_92618, stops: [stop("in", IRVINE_92618.lat, IRVINE_92618.lng)] }).distanceMiles,
      );
    }
  });

  it("keeps the Irvine 92618 internal point routable and rejects Los Angeles and San Diego", () => {
    expect(isRoutableCoordinate(IRVINE_92618.lat, IRVINE_92618.lng)).toBe(true);
    expect(isInsideServiceArea(IRVINE_92618.lat, IRVINE_92618.lng)).toBe(true);
    const irvine = optimizeManifest({
      depot: IRVINE_92618,
      stops: [stop("92618", IRVINE_92618.lat, IRVINE_92618.lng)],
    });
    expect(irvine.sequence.map((s) => s.id)).toEqual(["92618"]);
    expect(irvine.violations).toEqual([]);
    expect(irvine.feasible).toBe(true);

    const la = stop("la", LOS_ANGELES_COUNTY.lat, LOS_ANGELES_COUNTY.lng);
    const sd = stop("sd", SAN_DIEGO_COUNTY.lat, SAN_DIEGO_COUNTY.lng, { kind: "laundry_return" });
    const route = optimizeManifest({ depot: IRVINE_92618, stops: [la, stop("92618", IRVINE_92618.lat, IRVINE_92618.lng), sd] });
    expect(isInsideServiceArea(LOS_ANGELES_COUNTY.lat, LOS_ANGELES_COUNTY.lng)).toBe(false);
    expect(isInsideServiceArea(SAN_DIEGO_COUNTY.lat, SAN_DIEGO_COUNTY.lng)).toBe(false);
    expect(route.sequence.map((s) => s.id)).toEqual(["92618"]);
    expect(route.feasible).toBe(true);
    expect(route.violations).toEqual([
      {
        code: "outside_service_area",
        severity: "warning",
        stopId: "la",
        lat: LOS_ANGELES_COUNTY.lat,
        lng: LOS_ANGELES_COUNTY.lng,
        message: "Stop la is outside the service area",
      },
      {
        code: "outside_service_area",
        severity: "warning",
        stopId: "sd",
        lat: SAN_DIEGO_COUNTY.lat,
        lng: SAN_DIEGO_COUNTY.lng,
        message: "Stop sd is outside the service area",
      },
    ]);
    expect(route.excluded?.map((stop) => stop.id)).toEqual(["la", "sd"]);
    expect(route.excluded?.every((stop) => stop.eta === null)).toBe(true);
  });

  it("does not treat 0,0 as a service-area rejection", () => {
    expect(isRoutableCoordinate(0, 0)).toBe(false);
    expect(isInsideServiceArea(0, 0)).toBe(false);
    const real = stop("92618", IRVINE_92618.lat, IRVINE_92618.lng);
    const only = optimizeManifest({ depot: IRVINE_92618, stops: [real] });
    const route = optimizeManifest({
      depot: IRVINE_92618,
      stops: [stop("zero", 0, 0), real],
    });
    expect(route.sequence.map((s) => s.id)).toEqual(["92618", "zero"]);
    expect(route.distanceMiles).toBe(only.distanceMiles);
    expect(route.durationMinutes).toBe(only.durationMinutes);
    expect(route.violations).toEqual([]);
  });

  it("drops an outside depot and still sequences the stops", () => {
    const real = stop("92618", IRVINE_92618.lat, IRVINE_92618.lng);
    const open = optimizeManifest({ depot: null, stops: [real] });
    const route = optimizeManifest({ depot: LOS_ANGELES_COUNTY, stops: [real] });
    expect(route.depot).toBeNull();
    expect(route.sequence.map((s) => s.id)).toEqual(["92618"]);
    expect(route.distanceMiles).toBeNull();
    expect(route.durationMinutes).toBeNull();
    expect(route.depotLegsUnmeasured).toBe(true);
    expect(open.distanceMiles).not.toBeNull();
    expect(route.distanceMiles).not.toBe(open.distanceMiles);
    expect(route.feasible).toBe(false);
    expect(route.violations).toEqual([
      {
        code: "depot",
        lat: LOS_ANGELES_COUNTY.lat,
        lng: LOS_ANGELES_COUNTY.lng,
        message: "Depot is outside the service area",
      },
    ]);
  });

  it("drops a depot when only the return end is outside", () => {
    const real = stop("92618", IRVINE_92618.lat, IRVINE_92618.lng);
    const open = optimizeManifest({ depot: null, stops: [real] });
    const route = optimizeManifest({
      depot: { start: IRVINE_92618, end: SAN_DIEGO_COUNTY },
      stops: [real],
    });
    expect(route.depot).toBeNull();
    expect(route.sequence.map((s) => s.id)).toEqual(open.sequence.map((s) => s.id));
    expect(route.distanceMiles).toBeNull();
    expect(route.depotLegsUnmeasured).toBe(true);
    expect(route.violations).toEqual([
      {
        code: "depot",
        lat: SAN_DIEGO_COUNTY.lat,
        lng: SAN_DIEGO_COUNTY.lng,
        message: "Depot is outside the service area",
      },
    ]);
  });

  it("ignores an outside GPS start and keeps an in-area depot", () => {
    const stops = [
      stop("92618", IRVINE_92618.lat, IRVINE_92618.lng),
      stop("east", 33.72, -117.8),
    ];
    const clean = optimizeManifest({ depot: IRVINE_92618, stops });
    const route = optimizeManifest({ depot: IRVINE_92618, origin: LOS_ANGELES_COUNTY, stops });
    expect(route.depot).toEqual(clean.depot);
    expect(route.sequence.map((s) => s.id)).toEqual(clean.sequence.map((s) => s.id));
    expect(route.distanceMiles).toBe(clean.distanceMiles);
    expect(route.durationMinutes).toBe(clean.durationMinutes);
    expect(route.feasible).toBe(true);
    expect(route.violations).toEqual([
      {
        code: "outside_service_area",
        severity: "warning",
        lat: LOS_ANGELES_COUNTY.lat,
        lng: LOS_ANGELES_COUNTY.lng,
        message: "Start is outside the service area",
      },
    ]);

    const noDepot = optimizeManifest({ depot: null, origin: LOS_ANGELES_COUNTY, stops: [stops[0]!] });
    const open = optimizeManifest({ depot: null, stops: [stops[0]!] });
    expect(noDepot.depot).toBeNull();
    expect(noDepot.sequence.map((s) => s.id)).toEqual(open.sequence.map((s) => s.id));
    expect(noDepot.distanceMiles).toBe(open.distanceMiles);
    expect(noDepot.violations.map((v) => v.code)).toEqual(["outside_service_area"]);
  });

  it("still reports a non-point depot as depot, not as outside the service area", () => {
    const route = optimizeManifest({
      depot: { lat: Number.NaN, lng: 0 },
      stops: [stop("92618", IRVINE_92618.lat, IRVINE_92618.lng)],
    });
    expect(route.depot).toBeNull();
    expect(route.sequence.map((s) => s.id)).toEqual(["92618"]);
    expect(route.violations.map((v) => v.code)).toEqual(["depot"]);
    expect(route.distanceMiles).toBeNull();
    expect(route.depotLegsUnmeasured).toBe(true);

    const zero = optimizeManifest({
      depot: { lat: 0, lng: 0 },
      stops: [stop("92618", IRVINE_92618.lat, IRVINE_92618.lng)],
    });
    expect(zero.violations.map((v) => v.code)).toEqual(["depot"]);
    expect(zero.distanceMiles).toBeNull();
    expect(zero.depotLegsUnmeasured).toBe(true);
  });

  it("leaves windows, the locked prefix, precedence, and service time unchanged inside the box", () => {
    const done = stop("done", 33.67, -117.74, { kind: "laundry_return", status: "done" });
    const store = stop("store", 33.7, -117.8, {
      kind: "retail_store_pickup",
      retailOrderId: "ord",
      status: "upcoming",
      windowStart: "8:00 AM",
      windowEnd: "6:00 PM",
    });
    const drop = stop("drop", 33.66, -117.75, {
      kind: "retail_dropoff",
      retailOrderId: "ord",
      status: "upcoming",
      windowStart: "8:00 AM",
      windowEnd: "6:00 PM",
    });
    const outside = stop("la", LOS_ANGELES_COUNTY.lat, LOS_ANGELES_COUNTY.lng, {
      units: 9,
      windowStart: "8:00 AM",
      windowEnd: "8:05 AM",
      status: "done",
    });
    const inside = optimizeManifest({
      depot: IRVINE_92618,
      stops: [drop, done, store],
      departAtMinutes: 8 * 60,
    });
    const withOutside = optimizeManifest({
      depot: IRVINE_92618,
      stops: [drop, outside, done, store],
      departAtMinutes: 8 * 60,
    });
    expect(inside.sequence.map((s) => s.id)).toEqual(["done", "store", "drop"]);
    expect(inside.violations).toEqual([]);
    expect(inside.feasible).toBe(true);
    expect(withOutside.sequence.map((s) => s.id)).toEqual(["la", "done", "store", "drop"]);
    expect(withOutside.excluded).toBeUndefined();
    expect(withOutside.distanceMiles).toBe(inside.distanceMiles);
    expect(withOutside.durationMinutes).toBe(inside.durationMinutes);
    expect(withOutside.feasible).toBe(true);
    expect(withOutside.violations).toEqual([
      {
        code: "outside_service_area",
        severity: "warning",
        stopId: "la",
        lat: LOS_ANGELES_COUNTY.lat,
        lng: LOS_ANGELES_COUNTY.lng,
        message: "Stop la is outside the service area",
      },
    ]);
  });

  it("is byte-identical for an in-area day when the Orange County box is passed explicitly", () => {
    const depot = { lat: 33.73, lng: -117.87 };
    const stops: SequenceStop[] = [
      { id: "s1", kind: "pickup", lat: 33.7455, lng: -117.8677, units: 2 },
      { id: "s2", kind: "parcel", lat: 33.7489, lng: -117.8601, units: 1 },
      { id: "s3", kind: "redeliver", lat: 33.7512, lng: -117.8541, units: 2, status: "done" },
      { id: "s4", kind: "parcel", lat: 33.7455, lng: -117.8482, units: 3, windowStart: "9:00 AM", windowEnd: "5:00 PM" },
    ];
    const implicit = optimizeManifest({ depot, stops, vehicleCapacity: 24, departAtMinutes: 8 * 60 });
    const explicit = optimizeManifest({
      depot,
      stops,
      vehicleCapacity: 24,
      departAtMinutes: 8 * 60,
      serviceArea: OC_SERVICE_AREA_BBOX,
    });
    expect(JSON.stringify(explicit)).toBe(JSON.stringify(implicit));
    expect(implicit.violations.filter((v) => v.code === "outside_service_area")).toEqual([]);
    expect(implicit.sequence.map((s) => s.id)).toContain("s3");
    expect(implicit.sequence[0]?.id).toBe("s3");
  });

  it("sequences another metro from its own box without an engine change", () => {
    const otherMetro: ServiceAreaBBox = { minLat: 30, maxLat: 30.6, minLng: -98, maxLng: -97.4 };
    const atx = { lat: 30.27, lng: -97.74 };
    const atxStop = stop("atx", atx.lat, atx.lng);
    const rejected = optimizeManifest({ depot: atx, stops: [atxStop] });
    const accepted = optimizeManifest({ depot: atx, stops: [atxStop], serviceArea: otherMetro });
    expect(rejected.depot).toBeNull();
    expect(rejected.sequence).toEqual([]);
    expect(rejected.violations.map((v) => v.code)).toEqual(["outside_service_area", "depot"]);
    expect(rejected.distanceMiles).toBeNull();
    expect(rejected.depotLegsUnmeasured).toBe(true);
    expect(rejected.excluded?.[0]).toMatchObject({ id: "atx", eta: null, reason: "outside_service_area" });
    expect(accepted.violations).toEqual([]);
    expect(accepted.sequence.map((s) => s.id)).toEqual(["atx"]);
    expect(accepted.depot).toEqual({ start: atx, end: atx });
  });

  it("matches the in-area closed tour from 82b37f0", () => {
    const depot = { lat: 33.73, lng: -117.87 };
    const stops: SequenceStop[] = [
      { id: "s1", kind: "pickup", lat: 33.7455, lng: -117.8677, units: 2 },
      { id: "s2", kind: "parcel", lat: 33.7489, lng: -117.8601, units: 1 },
      { id: "s3", kind: "redeliver", lat: 33.7512, lng: -117.8541, units: 2 },
      { id: "s4", kind: "parcel", lat: 33.7455, lng: -117.8482, units: 3 },
      { id: "s5", kind: "pickup", lat: 33.7398, lng: -117.8423, units: 1 },
      { id: "s6", kind: "pickup", lat: 33.736, lng: -117.85, units: 2 },
      { id: "s7", kind: "parcel", lat: 33.7321, lng: -117.8602, units: 1 },
      { id: "s8", kind: "redeliver", lat: 33.738, lng: -117.865, units: 4 },
    ];
    const route = optimizeManifest({ depot, stops, vehicleCapacity: 24 });
    expect(JSON.stringify(route)).toBe(
      "{\"sequence\":[{\"id\":\"s7\",\"kind\":\"parcel\",\"lat\":33.7321,\"lng\":-117.8602,\"units\":1},{\"id\":\"s6\",\"kind\":\"pickup\",\"lat\":33.736,\"lng\":-117.85,\"units\":2},{\"id\":\"s5\",\"kind\":\"pickup\",\"lat\":33.7398,\"lng\":-117.8423,\"units\":1},{\"id\":\"s4\",\"kind\":\"parcel\",\"lat\":33.7455,\"lng\":-117.8482,\"units\":3},{\"id\":\"s3\",\"kind\":\"redeliver\",\"lat\":33.7512,\"lng\":-117.8541,\"units\":2},{\"id\":\"s2\",\"kind\":\"parcel\",\"lat\":33.7489,\"lng\":-117.8601,\"units\":1},{\"id\":\"s1\",\"kind\":\"pickup\",\"lat\":33.7455,\"lng\":-117.8677,\"units\":2},{\"id\":\"s8\",\"kind\":\"redeliver\",\"lat\":33.738,\"lng\":-117.865,\"units\":4}],\"depot\":{\"start\":{\"lat\":33.73,\"lng\":-117.87},\"end\":{\"lat\":33.73,\"lng\":-117.87}},\"distanceMiles\":4.82,\"durationMinutes\":48,\"initialLoad\":11,\"peakLoad\":13,\"capacity\":24,\"capacityBags\":null,\"capacityParcels\":null,\"fill\":0.542,\"utilization\":0.726,\"loadedLegRatio\":1,\"feasible\":true,\"violations\":[],\"laundryLegs\":5,\"parcelLegs\":3,\"loadProfile\":[{\"afterStopId\":\"s7\",\"load\":10,\"bags\":6,\"parcels\":4},{\"afterStopId\":\"s6\",\"load\":12,\"bags\":8,\"parcels\":4},{\"afterStopId\":\"s5\",\"load\":13,\"bags\":9,\"parcels\":4},{\"afterStopId\":\"s4\",\"load\":10,\"bags\":9,\"parcels\":1},{\"afterStopId\":\"s3\",\"load\":8,\"bags\":7,\"parcels\":1},{\"afterStopId\":\"s2\",\"load\":7,\"bags\":7,\"parcels\":0},{\"afterStopId\":\"s1\",\"load\":9,\"bags\":9,\"parcels\":0},{\"afterStopId\":\"s8\",\"load\":5,\"bags\":5,\"parcels\":0}]}",
    );
    expect(route.excluded).toBeUndefined();
    expect(route.depotLegsUnmeasured).toBeUndefined();
  });

  it("excludes every free leg of a retail order that touches the outside", () => {
    const store = stop("store", IRVINE_92618.lat, IRVINE_92618.lng, {
      kind: "retail_store_pickup",
      retailOrderId: "ord",
      units: 2,
    });
    const drop = stop("drop", LOS_ANGELES_COUNTY.lat, LOS_ANGELES_COUNTY.lng, {
      kind: "retail_dropoff",
      retailOrderId: "ord",
      units: 2,
      windowStart: "8:00 AM",
      windowEnd: "8:10 AM",
    });
    const bag = stop("bag", 33.7, -117.8);
    const route = optimizeManifest({
      depot: IRVINE_92618,
      stops: [drop, bag, store],
      departAtMinutes: 8 * 60,
    });
    expect(route.sequence.map((s) => s.id)).toEqual(["bag"]);
    expect(route.excluded?.map((s) => s.id)).toEqual(["drop", "store"]);
    expect(route.excluded?.every((s) => s.eta === null && s.serviceMinutes === 4)).toBe(true);
    expect(route.feasible).toBe(true);
    expect(route.loadProfile.every((leg) => leg.parcels >= 0 && leg.bags >= 0)).toBe(true);
    expect(route.violations).toEqual([
      {
        code: "outside_service_area",
        severity: "warning",
        retailOrderId: "ord",
        stopIds: ["drop", "store"],
        message: "Retail order ord is outside the service area (drop, store)",
      },
      {
        code: "window",
        severity: "warning",
        stopId: "drop",
        message: "Stop drop window closes during the route",
      },
    ]);
  });

  it("keeps a done stop in place and does not split an order that already started", () => {
    const store = stop("store", LOS_ANGELES_COUNTY.lat, LOS_ANGELES_COUNTY.lng, {
      kind: "retail_store_pickup",
      retailOrderId: "ord",
      units: 2,
      status: "done",
    });
    const drop = stop("drop", IRVINE_92618.lat, IRVINE_92618.lng, {
      kind: "retail_dropoff",
      retailOrderId: "ord",
      units: 2,
    });
    const route = optimizeManifest({ depot: IRVINE_92618, stops: [drop, store] });
    expect(route.sequence.map((s) => s.id)).toEqual(["store", "drop"]);
    expect(route.excluded).toBeUndefined();
    expect(route.feasible).toBe(true);
    expect(route.loadProfile.every((leg) => leg.parcels >= 0)).toBe(true);
    expect(route.violations).toEqual([
      {
        code: "outside_service_area",
        severity: "warning",
        retailOrderId: "ord",
        stopIds: ["drop", "store"],
        message: "Retail order ord is outside the service area (drop, store)",
      },
    ]);
  });

  it("never splits a retail order and never goes negative", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rnd = mulberry32(80_000 + seed);
      const stops: SequenceStop[] = [stop("anchor", IRVINE_92618.lat, IRVINE_92618.lng)];
      const orders: { id: string; legs: SequenceStop[] }[] = [];
      const nOrders = 1 + Math.floor(rnd() * 3);
      for (let o = 0; o < nOrders; o++) {
        const retailOrderId = `ord-${seed}-${o}`;
        const legs: SequenceStop[] = [];
        const nPickups = 1 + Math.floor(rnd() * 2);
        let units = 0;
        for (let p = 0; p < nPickups; p++) {
          const point = rnd() < 0.45 ? pointOutside(rnd) : pointInside(rnd);
          const leg = stop(`pu-${seed}-${o}-${p}`, point.lat, point.lng, {
            kind: "retail_store_pickup",
            retailOrderId,
            units: 1,
            status: rnd() < 0.25 ? "done" : "upcoming",
          });
          units += 1;
          legs.push(leg);
        }
        const dropPoint = rnd() < 0.45 ? pointOutside(rnd) : pointInside(rnd);
        legs.push(stop(`do-${seed}-${o}`, dropPoint.lat, dropPoint.lng, {
          kind: "retail_dropoff",
          retailOrderId,
          units,
          status: "upcoming",
        }));
        orders.push({ id: retailOrderId, legs });
        stops.push(...legs);
      }
      const loose = rnd() < 0.5 ? pointOutside(rnd) : pointInside(rnd);
      stops.push(stop(`bag-${seed}`, loose.lat, loose.lng, { status: rnd() < 0.2 ? "done" : "upcoming" }));
      const route = optimizeManifest({ depot: IRVINE_92618, stops });
      const sequenced = new Set(route.sequence.map((s) => s.id));
      const excluded = new Set((route.excluded ?? []).map((s) => s.id));
      for (const order of orders) {
        const pickups = order.legs.filter((leg) => leg.kind === "retail_store_pickup");
        const drops = order.legs.filter((leg) => leg.kind === "retail_dropoff");
        const pickupIn = pickups.some((leg) => sequenced.has(leg.id));
        const dropIn = drops.some((leg) => sequenced.has(leg.id));
        if (dropIn) expect(pickups.every((leg) => sequenced.has(leg.id)), `seed ${seed} ${order.id} pickups`).toBe(true);
        if (pickupIn) expect(drops.every((leg) => sequenced.has(leg.id)), `seed ${seed} ${order.id} drops`).toBe(true);
        const free = order.legs.filter((leg) => leg.status !== "done" && leg.status !== "active");
        const freeIn = free.filter((leg) => sequenced.has(leg.id));
        expect(freeIn.length === 0 || freeIn.length === free.length, `seed ${seed} ${order.id} split`).toBe(true);
      }
      for (const stop of stops) {
        if (stop.status === "done" || stop.status === "active") {
          expect(sequenced.has(stop.id), `seed ${seed} locked ${stop.id}`).toBe(true);
          expect(excluded.has(stop.id), `seed ${seed} locked excluded ${stop.id}`).toBe(false);
        }
      }
      expect(route.loadProfile.every((leg) => leg.load >= 0 && leg.bags >= 0 && leg.parcels >= 0), `seed ${seed} load`).toBe(true);
      expect(route.feasible, `seed ${seed}`).toBe(true);
      for (const row of route.excluded ?? []) expect(row.eta, row.id).toBeNull();
      const tainted = orders.filter((order) => order.legs.some((leg) => isRoutableCoordinate(leg.lat, leg.lng) && !isInsideServiceArea(leg.lat as number, leg.lng as number)));
      const reported = route.violations.filter((v) => v.code === "outside_service_area" && v.retailOrderId);
      expect(reported, `seed ${seed} orders`).toHaveLength(tainted.length);
      for (const violation of reported) {
        const order = orders.find((item) => item.id === violation.retailOrderId);
        expect(violation.severity).toBe("warning");
        expect(violation.stopIds).toEqual(order?.legs.map((leg) => leg.id));
      }
    }
  });

  it("never puts a routable out-of-bbox laundry stop in the sequence", () => {
    for (let seed = 1; seed <= 80; seed++) {
      const rnd = mulberry32(50_000 + seed);
      const stops: SequenceStop[] = [stop("anchor", IRVINE_92618.lat, IRVINE_92618.lng)];
      for (let i = 0; i < 6; i++) {
        const point = rnd() < 0.5 ? pointOutside(rnd) : pointInside(rnd);
        stops.push(stop(`p-${seed}-${i}`, point.lat, point.lng));
      }
      const global = pointOnEarth(rnd);
      stops.push(stop(`g-${seed}`, global.lat, global.lng, { kind: "laundry_return" }));
      const route = optimizeManifest({ depot: IRVINE_92618, stops });
      for (const sequenced of route.sequence) {
        if (!isRoutableCoordinate(sequenced.lat, sequenced.lng, sequenced.coordSource)) continue;
        expect(isInsideServiceArea(sequenced.lat as number, sequenced.lng as number), `seed ${seed} ${sequenced.id}`).toBe(true);
      }
      for (const candidate of stops) {
        if (!isRoutableCoordinate(candidate.lat, candidate.lng)) continue;
        if (isInsideServiceArea(candidate.lat as number, candidate.lng as number)) {
          expect(route.sequence.some((s) => s.id === candidate.id), `seed ${seed} ${candidate.id}`).toBe(true);
          continue;
        }
        expect(route.sequence.some((s) => s.id === candidate.id), `seed ${seed} ${candidate.id}`).toBe(false);
        expect(route.violations, `seed ${seed} ${candidate.id}`).toContainEqual(
          expect.objectContaining({
            code: "outside_service_area",
            stopId: candidate.id,
            lat: candidate.lat,
            lng: candidate.lng,
          }),
        );
      }
    }
  });
});

function pointInside(rnd: () => number): { lat: number; lng: number } {
  return {
    lat: box.minLat + rnd() * (box.maxLat - box.minLat),
    lng: box.minLng + rnd() * (box.maxLng - box.minLng),
  };
}

function pointOutside(rnd: () => number): { lat: number; lng: number } {
  const edge = Math.floor(rnd() * 4);
  const alongLat = box.minLat + rnd() * (box.maxLat - box.minLat);
  const alongLng = box.minLng + rnd() * (box.maxLng - box.minLng);
  const bump = 0.001 + rnd() * 2;
  if (edge === 0) return { lat: box.minLat - bump, lng: alongLng };
  if (edge === 1) return { lat: box.maxLat + bump, lng: alongLng };
  if (edge === 2) return { lat: alongLat, lng: box.minLng - bump };
  return { lat: alongLat, lng: box.maxLng + bump };
}

function pointOnEarth(rnd: () => number): { lat: number; lng: number } {
  let lat = -89 + rnd() * 178;
  let lng = -179 + rnd() * 358;
  if (lat === 0 && lng === 0) lat = 0.1;
  return { lat, lng };
}
