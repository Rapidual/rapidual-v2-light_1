/**
 * SYNTHETIC TEST DATA — not real customers, addresses, or depot.
 *
 * Coordinates sit on a synthetic plane around (0, 0). They are not customers,
 * street addresses, or a WashHQ depot.
 */
import { describe, expect, it } from "vitest";
import { isRetailKind, milesBetween, stopAddsLoad, stopStartsLoaded } from "@rapidual/utils";
import {
  isRoutableCoordinate,
  optimizeManifest as routeManifest,
  validateRoute,
  type CapacityConfig,
  type LatLng,
  type OptimizeInput,
  type OptimizedRoute,
  type SequenceStop,
} from "./index";

const SYNTHETIC = "SYNTHETIC TEST DATA — not real customers, addresses, or depot";

/**
 * This file's coordinates are a synthetic plane around 0,0, not Orange County.
 * The plane is named here the way a new metro would pass its own box, so the
 * seeded days stay byte-identical. The Orange County default is tested in
 * service-area.test.ts.
 */
const SYNTHETIC_SERVICE_AREA = { minLat: -1, maxLat: 2, minLng: -1, maxLng: 2 };

function optimizeManifest(input: OptimizeInput): OptimizedRoute {
  return routeManifest({ ...input, serviceArea: input.serviceArea ?? SYNTHETIC_SERVICE_AREA });
}

const depot: LatLng = { lat: 0.000001, lng: 0 };

function tourMiles(start: LatLng, end: LatLng, stops: Array<{ lat: number | null; lng: number | null }>): number {
  const at = (p: { lat: number | null; lng: number | null }): LatLng => {
    if (p.lat == null || p.lng == null) throw new Error("tour miles need a pin");
    return { lat: p.lat, lng: p.lng };
  };
  if (stops.length === 0) return 0;
  let total = milesBetween(start, at(stops[0]!));
  for (let i = 0; i < stops.length - 1; i++) total += milesBetween(at(stops[i]!), at(stops[i + 1]!));
  total += milesBetween(at(stops[stops.length - 1]!), end);
  return Number(total.toFixed(2));
}

function replay(sequence: SequenceStop[]): { stopId?: string; bags: number; parcels: number }[] {
  let bags = 0;
  let parcels = 0;
  const bump = (stop: SequenceStop, sign: 1 | -1) => {
    const delta = sign * stop.units;
    if (isRetailKind(stop.kind)) parcels += delta;
    else bags += delta;
  };
  for (const stop of sequence) {
    if (stopStartsLoaded(stop.kind)) bump(stop, 1);
  }
  const samples: { stopId?: string; bags: number; parcels: number }[] = [{ bags, parcels }];
  for (const stop of sequence) {
    bump(stop, stopAddsLoad(stop.kind) ? 1 : -1);
    samples.push({ stopId: stop.id, bags, parcels });
  }
  return samples;
}

function loadKey(v: { code: string; dimension?: string; load?: number; stopId?: string }): string {
  return `${v.code}|${v.dimension ?? ""}|${v.load}|${v.stopId ?? ""}`;
}

function expectedLoadKeys(
  samples: { stopId?: string; bags: number; parcels: number }[],
  capacity: CapacityConfig | undefined,
): string[] {
  const keys: string[] = [];
  for (const sample of samples) {
    const units = sample.bags + sample.parcels;
    if (sample.bags < 0) keys.push(loadKey({ code: "negative_load", dimension: "bags", load: sample.bags, stopId: sample.stopId }));
    if (sample.parcels < 0) keys.push(loadKey({ code: "negative_load", dimension: "parcels", load: sample.parcels, stopId: sample.stopId }));
    if (capacity?.bags != null && sample.bags > capacity.bags) {
      keys.push(loadKey({ code: "over_capacity", dimension: "bags", load: sample.bags, stopId: sample.stopId }));
    }
    if (capacity?.parcels != null && sample.parcels > capacity.parcels) {
      keys.push(loadKey({ code: "over_capacity", dimension: "parcels", load: sample.parcels, stopId: sample.stopId }));
    }
    if (capacity?.units != null && units > capacity.units) {
      keys.push(loadKey({ code: "over_capacity", dimension: "units", load: units, stopId: sample.stopId }));
    }
  }
  return keys.sort();
}

/** mulberry32. Same seed, same sequence, on every machine. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function synthesize(seed: number): { stops: SequenceStop[]; capacity?: CapacityConfig } {
  const rnd = mulberry32(seed);
  const stops: SequenceStop[] = [];
  const point = (): LatLng => ({ lat: (rnd() - 0.5) * 0.2, lng: (rnd() - 0.5) * 0.2 });
  const nLaundry = Math.floor(rnd() * 5);
  for (let i = 0; i < nLaundry; i++) {
    const returning = rnd() < 0.5;
    stops.push({
      id: `bag-${seed}-${i}`,
      kind: returning ? "laundry_return" : "laundry_pickup",
      ...point(),
      units: 1 + Math.floor(rnd() * 3),
    });
  }
  const nOrders = Math.floor(rnd() * 3);
  for (let o = 0; o < nOrders; o++) {
    const retailOrderId = `ord-${seed}-${o}`;
    const nRetailers = 1 + Math.floor(rnd() * 3);
    let parcels = 0;
    for (let r = 0; r < nRetailers; r++) {
      const units = 1 + Math.floor(rnd() * 3);
      parcels += units;
      stops.push({
        id: `pu-${seed}-${o}-${r}`,
        kind: "retail_store_pickup",
        ...point(),
        units,
        retailOrderId,
        retailerId: `synth-retailer-${r}`,
      });
    }
    // A few orders drop more parcels than the stores handed over, so load goes negative
    // even after precedence is satisfied. The old clamp would have hidden that.
    const inflate = rnd() < 0.2 ? 2 : 0;
    stops.push({
      id: `do-${seed}-${o}`,
      kind: "retail_dropoff",
      ...point(),
      units: parcels + inflate,
      retailOrderId,
    });
  }
  for (let i = stops.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const swap = stops[i]!;
    stops[i] = stops[j]!;
    stops[j] = swap;
  }
  const mode = rnd();
  const capacity = mode < 0.34 ? undefined : mode < 0.67 ? { bags: 2, parcels: 2, units: 3 } : { bags: 40, parcels: 40, units: 80 };
  return { stops, capacity };
}

describe(`route invariants (${SYNTHETIC})`, () => {
  it("visits the store before the nearer drop-off", () => {
    // The drop-off is the nearest stop to the depot. Unconstrained nearest-neighbour
    // delivers it first and drives the parcel load negative.
    const store: SequenceStop = {
      id: "store",
      kind: "retail_store_pickup",
      lat: 0.2,
      lng: 0.2,
      units: 2,
      retailOrderId: "ord-1",
      retailerId: "synth-retailer-a",
    };
    const drop: SequenceStop = {
      id: "drop",
      kind: "retail_dropoff",
      lat: 0.001,
      lng: 0.001,
      units: 2,
      retailOrderId: "ord-1",
    };
    const laundry: SequenceStop = {
      id: "laundry",
      kind: "laundry_pickup",
      lat: 0.03,
      lng: -0.02,
      units: 1,
    };
    const stops = [drop, laundry, store];
    const capacity = { bags: 10, parcels: 10, units: 20 };
    const route = optimizeManifest({ depot, stops, capacity });

    const ids = route.sequence.map((s) => s.id);
    expect(ids.indexOf("store")).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf("store")).toBeLessThan(ids.indexOf("drop"));
    expect(new Set(ids).size).toBe(stops.length);
    expect(route.loadProfile.every((leg) => leg.parcels >= 0 && leg.bags >= 0)).toBe(true);
    expect(route.feasible).toBe(true);
    expect(route.violations).toEqual([]);
    expect(route.depot).toEqual({ start: depot, end: depot });

    const again = optimizeManifest({ depot, stops: [store, drop, laundry], capacity });
    expect(again.sequence.map((s) => s.id)).toEqual(ids);

    const illegal = validateRoute([drop, store, laundry], stops, { depot, capacity });
    expect(illegal.ok).toBe(false);
    expect(illegal.violations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "precedence", stopId: "drop", retailOrderId: "ord-1" }),
        expect.objectContaining({ code: "negative_load", dimension: "parcels", load: -2, stopId: "drop" }),
      ]),
    );
  });

  it("rejects a shorter 2-opt reversal that delivers before both store pickups", () => {
    const storeA: SequenceStop = {
      id: "store-a",
      kind: "retail_store_pickup",
      lat: 0.05,
      lng: 0,
      units: 1,
      retailOrderId: "ord-2",
      retailerId: "synth-retailer-a",
    };
    const storeB: SequenceStop = {
      id: "store-b",
      kind: "retail_store_pickup",
      lat: 0,
      lng: 0.01,
      units: 1,
      retailOrderId: "ord-2",
      retailerId: "synth-retailer-b",
    };
    const drop: SequenceStop = {
      id: "drop",
      kind: "retail_dropoff",
      lat: 0,
      lng: 0.011,
      units: 2,
      retailOrderId: "ord-2",
    };
    const stops = [storeB, drop, storeA];
    const route = optimizeManifest({ depot, stops, capacity: { parcels: 5, units: 5 } });
    const ids = route.sequence.map((s) => s.id);
    expect(ids).toEqual(["store-a", "store-b", "drop"]);

    const illegalOrder = [storeB, drop, storeA];
    expect(tourMiles(depot, depot, illegalOrder)).toBeLessThan(route.distanceMiles ?? Number.POSITIVE_INFINITY);
    const illegal = validateRoute(illegalOrder, stops, { depot, capacity: { parcels: 5, units: 5 } });
    expect(illegal.violations.some((v) => v.code === "precedence")).toBe(true);
    expect(illegal.violations.some((v) => v.code === "negative_load" && v.load != null && v.load < 0)).toBe(true);
    expect(route.feasible).toBe(true);
  });

  it("records a negative parcel load instead of clamping it to zero", () => {
    const store: SequenceStop = {
      id: "store",
      kind: "retail_store_pickup",
      lat: 0.02,
      lng: 0,
      units: 1,
      retailOrderId: "ord-3",
      retailerId: "synth-retailer-a",
    };
    const drop: SequenceStop = {
      id: "drop",
      kind: "retail_dropoff",
      lat: 0.04,
      lng: 0,
      units: 3,
      retailOrderId: "ord-3",
    };
    const route = optimizeManifest({ depot, stops: [drop, store], capacity: { parcels: 10 } });
    expect(route.sequence.map((s) => s.id)).toEqual(["store", "drop"]);
    expect(route.loadProfile.map((leg) => leg.parcels)).toEqual([1, -2]);
    expect(route.feasible).toBe(false);
    expect(route.violations).toContainEqual(
      expect.objectContaining({ code: "negative_load", dimension: "parcels", load: -2, stopId: "drop" }),
    );
    expect(route.violations.some((v) => v.code === "negative_load" && v.load === 0)).toBe(false);
  });

  it("flags an over-capacity compartment without a combined default", () => {
    const store: SequenceStop = {
      id: "store",
      kind: "retail_store_pickup",
      lat: 0.02,
      lng: 0,
      units: 5,
      retailOrderId: "ord-4",
      retailerId: "synth-retailer-a",
    };
    const drop: SequenceStop = {
      id: "drop",
      kind: "retail_dropoff",
      lat: 0.04,
      lng: 0,
      units: 5,
      retailOrderId: "ord-4",
    };
    const route = optimizeManifest({ depot, stops: [store, drop], capacity: { parcels: 3, bags: 9 } });
    expect(route.feasible).toBe(false);
    expect(route.capacity).toBeNull();
    expect(route.capacityParcels).toBe(3);
    expect(route.fill).toBeNull();
    expect(route.violations).toContainEqual(
      expect.objectContaining({ code: "over_capacity", dimension: "parcels", load: 5, capacity: 3, stopId: "store" }),
    );
    expect(route.violations.some((v) => v.code === "negative_load")).toBe(false);
  });

  it("keeps every stop and reports no violations when capacity is omitted", () => {
    const stops: SequenceStop[] = [
      { id: "ret", kind: "laundry_return", lat: 0.01, lng: 0, units: 30 },
      { id: "pu", kind: "laundry_pickup", lat: 0.02, lng: 0.01, units: 8 },
    ];
    const open = optimizeManifest({ depot, stops, capacity: undefined });
    expect(open.capacity).toBeNull();
    expect(open.capacityBags).toBeNull();
    expect(open.capacityParcels).toBeNull();
    expect(open.peakLoad).toBeGreaterThan(24);
    expect(open.sequence.map((s) => s.id).sort()).toEqual(["pu", "ret"]);
    expect(open.feasible).toBe(true);
    expect(open.violations).toEqual([]);

    const capped = optimizeManifest({ depot, stops: [stops[0]!], vehicleCapacity: 4 });
    expect(capped.capacity).toBe(4);
    expect(capped.sequence).toHaveLength(1);
    expect(capped.feasible).toBe(false);
    expect(capped.violations).toContainEqual(
      expect.objectContaining({ code: "over_capacity", dimension: "units", load: 30, capacity: 4 }),
    );
  });

  it("does not invent depot coordinates when the input is not a point", () => {
    const stop: SequenceStop = { id: "only", kind: "pickup", lat: 0.01, lng: 0, units: 1 };
    const route = optimizeManifest({ depot: { lat: Number.NaN, lng: 0 }, stops: [stop], capacity: { units: 5 } });
    expect(route.depot).toBeNull();
    expect(route.sequence.map((s) => s.id)).toEqual(["only"]);
    expect(route.violations.some((v) => v.code === "depot")).toBe(true);
    expect(route.feasible).toBe(false);
    expect(route.distanceMiles).toBeNull();
    expect(route.durationMinutes).toBeNull();
    expect(route.depotLegsUnmeasured).toBe(true);
  });

  it("does not route from a 0,0 or out-of-range depot", () => {
    const stop: SequenceStop = { id: "only", kind: "pickup", lat: 0.01, lng: 0, units: 1 };
    const open = optimizeManifest({ depot: null, stops: [stop], capacity: { units: 5 } });
    const badDepots = [
      { lat: 0, lng: 0 },
      { lat: 91, lng: 0 },
      { lat: -91, lng: 0 },
      { lat: 0, lng: 181 },
      { lat: 0, lng: -181 },
      { lat: Number.POSITIVE_INFINITY, lng: 1 },
    ];
    for (const bad of badDepots) {
      const route = optimizeManifest({ depot: bad, stops: [stop], capacity: { units: 5 } });
      expect(route.depot).toBeNull();
      expect(route.distanceMiles).toBeNull();
      expect(route.durationMinutes).toBeNull();
      expect(route.depotLegsUnmeasured).toBe(true);
      expect(open.distanceMiles).not.toBeNull();
      expect(route.sequence.map((s) => s.id)).toEqual(["only"]);
      expect(route.violations.some((v) => v.code === "depot")).toBe(true);
      expect(route.feasible).toBe(false);
    }
    const split = optimizeManifest({
      depot: { start: { lat: 0, lng: 0 }, end: { lat: 0.2, lng: 0 } },
      stops: [stop],
      capacity: { units: 5 },
    });
    expect(split.depot).toBeNull();
    expect(split.distanceMiles).toBeNull();
    expect(split.depotLegsUnmeasured).toBe(true);
    expect(split.violations.some((v) => v.code === "depot")).toBe(true);
    expect(isRoutableCoordinate(90, 180)).toBe(true);
    expect(isRoutableCoordinate(-90, -180)).toBe(true);
    expect(isRoutableCoordinate(0, 1)).toBe(true);
    expect(isRoutableCoordinate(1, 0)).toBe(true);
    expect(isRoutableCoordinate(91, 0)).toBe(false);
    expect(isRoutableCoordinate(0, 181)).toBe(false);
    expect(isRoutableCoordinate(Number.NaN, 1)).toBe(false);
    expect(isRoutableCoordinate(0, 0)).toBe(false);
  });

  it("does not route a stop outside the coordinate range", () => {
    const real: SequenceStop = { id: "real", kind: "pickup", lat: 0.02, lng: 0.01, units: 1 };
    const bad: SequenceStop = { id: "bad", kind: "pickup", lat: 91, lng: 0, units: 1 };
    const only = optimizeManifest({ depot, stops: [real], capacity: { units: 5 } });
    const route = optimizeManifest({ depot, stops: [bad, real], capacity: { units: 5 } });
    expect(isRoutableCoordinate(bad.lat, bad.lng)).toBe(false);
    expect(route.distanceMiles).toBe(only.distanceMiles);
    expect(route.sequence.map((s) => s.id)).toContain("bad");
  });

  it("breaks an equal-distance tie by stop id, independent of input order", () => {
    const a: SequenceStop = { id: "a", kind: "pickup", lat: 0.1, lng: 0.1, units: 1 };
    const b: SequenceStop = { id: "b", kind: "pickup", lat: 0.1, lng: 0.1, units: 1 };
    const forward = optimizeManifest({ depot, stops: [b, a], capacity: { bags: 5, units: 5 } });
    const backward = optimizeManifest({ depot, stops: [a, b], capacity: { bags: 5, units: 5 } });
    expect(forward.sequence.map((s) => s.id)).toEqual(["a", "b"]);
    expect(backward.sequence.map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("returns to the caller-supplied depot end", () => {
    const start = { lat: 0.000001, lng: 0 };
    const end = { lat: 0.2, lng: 0 };
    const stop: SequenceStop = { id: "only", kind: "pickup", lat: 0, lng: 0.05, units: 1 };
    const closed = optimizeManifest({ depot: start, stops: [stop], capacity: { units: 5 } });
    const open = optimizeManifest({ depot: { start, end }, stops: [stop], capacity: { units: 5 } });
    expect(open.depot).toEqual({ start, end });
    expect(open.distanceMiles ?? 0).toBeGreaterThan(closed.distanceMiles ?? 0);
    expect(open.distanceMiles).toBe(tourMiles(start, end, [stop]));
    const check = validateRoute(open.sequence, [stop], { depot: { start, end }, capacity: { units: 5 } });
    expect(check.ok).toBe(true);
  });

  it("checks each invariant on its own", () => {
    const store: SequenceStop = {
      id: "store",
      kind: "retail_store_pickup",
      lat: 0.02,
      lng: 0,
      units: 1,
      retailOrderId: "ord-5",
      retailerId: "synth-retailer-a",
    };
    const drop: SequenceStop = {
      id: "drop",
      kind: "retail_dropoff",
      lat: 0.03,
      lng: 0,
      units: 1,
      retailOrderId: "ord-5",
    };
    const stops = [store, drop];
    const good = validateRoute([store, drop], stops, { depot, capacity: { parcels: 4, units: 4 } });
    expect(good.ok).toBe(true);

    const openPath = validateRoute([store, drop], stops, { capacity: { parcels: 4 } });
    expect(openPath.violations.map((v) => v.code)).not.toContain("depot");
    expect(openPath.ok).toBe(true);

    const brokenEnd = validateRoute([store, drop], stops, {
      depot: { start: depot, end: { lat: Number.NaN, lng: 0 } },
      capacity: { parcels: 4 },
    });
    expect(brokenEnd.violations.map((v) => v.code)).toContain("depot");

    const skipped = validateRoute([store], stops, { depot });
    expect(skipped.violations).toContainEqual(expect.objectContaining({ code: "missing_stop", stopId: "drop" }));

    const doubled = validateRoute([store, drop, store], stops, { depot, capacity: { parcels: 4 } });
    expect(doubled.violations).toContainEqual(expect.objectContaining({ code: "duplicate_stop", stopId: "store" }));

    const stranger: SequenceStop = { id: "extra", kind: "pickup", lat: 0.1, lng: 0.1, units: 1 };
    const extra = validateRoute([store, drop, stranger], stops, { depot, capacity: { parcels: 4, bags: 4 } });
    expect(extra.violations).toContainEqual(expect.objectContaining({ code: "extra_stop", stopId: "extra" }));
  });

  it("holds the route invariants for seeded random days", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { stops, capacity } = synthesize(seed);
      const route = optimizeManifest({ depot, stops, capacity });
      const reversed = optimizeManifest({ depot, stops: [...stops].reverse(), capacity });
      expect(reversed.sequence.map((s) => s.id), `seed ${seed} order`).toEqual(route.sequence.map((s) => s.id));
      expect(reversed.distanceMiles, `seed ${seed} distance`).toBe(route.distanceMiles);

      expect(route.sequence.map((s) => s.id).sort(), `seed ${seed} visits`).toEqual(stops.map((s) => s.id).sort());
      expect(route.depot).toEqual({ start: depot, end: depot });

      const need = new Map<string, number>();
      for (const stop of stops) {
        if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
          need.set(stop.retailOrderId, (need.get(stop.retailOrderId) ?? 0) + 1);
        }
      }
      const seen = new Map<string, number>();
      for (const stop of route.sequence) {
        if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
          seen.set(stop.retailOrderId, (seen.get(stop.retailOrderId) ?? 0) + 1);
        }
        if (stop.kind === "retail_dropoff" && stop.retailOrderId) {
          expect(seen.get(stop.retailOrderId) ?? 0, `seed ${seed} ${stop.id}`).toBeGreaterThanOrEqual(need.get(stop.retailOrderId) ?? 0);
        }
      }

      const samples = replay(route.sequence);
      expect(route.loadProfile.map((leg) => ({ load: leg.load, bags: leg.bags, parcels: leg.parcels }))).toEqual(
        samples.slice(1).map((s) => ({ load: s.bags + s.parcels, bags: s.bags, parcels: s.parcels })),
      );
      const actualKeys = route.violations
        .filter((v) => v.code === "negative_load" || v.code === "over_capacity")
        .map((v) => loadKey(v))
        .sort();
      expect(actualKeys, `seed ${seed} loads`).toEqual(expectedLoadKeys(samples, capacity));
      for (const violation of route.violations) {
        if (violation.code === "negative_load") expect(violation.load, `seed ${seed}`).toBeLessThan(0);
      }
      if (!capacity) expect(route.violations.some((v) => v.code === "over_capacity")).toBe(false);

      const check = validateRoute(route.sequence, stops, { depot, capacity });
      expect(check.ok, `seed ${seed}`).toBe(route.feasible);
      expect(check.violations.some((v) => v.code === "precedence" || v.code === "missing_stop" || v.code === "depot")).toBe(false);
    }
  });
});

describe(`windows and locked stops (${SYNTHETIC})`, () => {
  const depot = { lat: 0.000001, lng: 0 };
  const departAtMinutes = 8 * 60;

  it("waits for a window and prefers a feasible order over the shorter late one", () => {
    const near: SequenceStop = {
      id: "near",
      kind: "laundry_pickup",
      lat: 0.01,
      lng: 0,
      units: 1,
      windowStart: "8:00 AM",
      windowEnd: "8:05 AM",
    };
    const closer: SequenceStop = {
      id: "closer",
      kind: "laundry_pickup",
      lat: 0.002,
      lng: 0,
      units: 1,
      windowStart: "8:00 AM",
      windowEnd: "12:00 PM",
    };
    const route = optimizeManifest({
      depot,
      stops: [closer, near],
      departAtMinutes,
      serviceMinutesPerStop: 4,
      avgSpeedMph: 18,
    });
    expect(route.sequence.map((s) => s.id)).toEqual(["near", "closer"]);
    expect(route.violations.filter((v) => v.code === "window")).toEqual([]);
    expect(route.feasible).toBe(true);
  });

  it("keeps an impossible stop and reports how late it is", () => {
    const late: SequenceStop = {
      id: "late",
      kind: "laundry_pickup",
      lat: 0.2,
      lng: 0,
      units: 1,
      windowStart: "8:00 AM",
      windowEnd: "8:10 AM",
    };
    const route = optimizeManifest({
      depot,
      stops: [late],
      departAtMinutes,
      serviceMinutesPerStop: 4,
      avgSpeedMph: 18,
    });
    expect(route.sequence.map((s) => s.id)).toEqual(["late"]);
    const violation = route.violations.find((v) => v.code === "window");
    expect(violation?.stopId).toBe("late");
    expect(violation?.latenessMinutes).toBeGreaterThan(0);
    expect(route.feasible).toBe(false);
  });

  it("does not move completed stops when re-planning from a new position", () => {
    const doneB: SequenceStop = { id: "done-b", kind: "laundry_return", lat: 0.5, lng: 0, units: 1, status: "done" };
    const doneA: SequenceStop = { id: "done-a", kind: "laundry_pickup", lat: 0.4, lng: 0, units: 1, status: "done" };
    const later: SequenceStop = { id: "later", kind: "laundry_pickup", lat: 0.2, lng: 0, units: 1, status: "upcoming" };
    const sooner: SequenceStop = { id: "sooner", kind: "laundry_pickup", lat: 0.01, lng: 0, units: 1, status: "upcoming" };
    const stops = [doneB, doneA, later, sooner];
    const origin = { lat: 0.001, lng: 0 };
    const route = optimizeManifest({ depot, origin, stops, departAtMinutes });
    const again = optimizeManifest({ depot, origin, stops, departAtMinutes });
    expect(route.sequence.map((s) => s.id)).toEqual(["done-b", "done-a", "sooner", "later"]);
    expect(again.sequence.map((s) => s.id)).toEqual(route.sequence.map((s) => s.id));
    expect(route.violations.filter((v) => v.code === "window")).toEqual([]);
  });

  it("holds wide windows, a locked prefix, and precedence across seeded days", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const rnd = mulberry32(20_000 + seed);
      const locked: SequenceStop[] = [
        { id: `lock-${seed}`, kind: "laundry_return", lat: rnd(), lng: rnd(), units: 1, status: "done" },
      ];
      const retailOrderId = `ord-win-${seed}`;
      const store: SequenceStop = {
        id: `store-${seed}`,
        kind: "retail_store_pickup",
        lat: rnd(),
        lng: rnd(),
        units: 1,
        status: "upcoming",
        retailOrderId,
        retailerId: "synth-a",
        windowStart: "12:00 AM",
        windowEnd: "11:59 PM",
      };
      const drop: SequenceStop = {
        id: `drop-${seed}`,
        kind: "retail_dropoff",
        lat: rnd() < 0.3 ? 0 : rnd(),
        lng: rnd() < 0.3 ? 0 : rnd(),
        units: 1,
        status: "upcoming",
        retailOrderId,
        windowStart: "12:00 AM",
        windowEnd: "11:59 PM",
      };
      const stops = [locked[0]!, drop, store];
      const route = optimizeManifest({ depot, stops, departAtMinutes, capacity: undefined });
      const again = optimizeManifest({ depot, stops, departAtMinutes, capacity: undefined });
      expect(route.sequence.map((s) => s.id), `seed ${seed}`).toEqual(again.sequence.map((s) => s.id));
      expect(route.sequence[0]?.id).toBe(locked[0]!.id);
      const ids = route.sequence.map((s) => s.id);
      expect(ids.indexOf(store.id)).toBeLessThan(ids.indexOf(drop.id));
      expect(route.violations.filter((v) => v.code === "window")).toEqual([]);
      expect(route.sequence).toHaveLength(stops.length);
    }
  });
});

describe(`unroutable stops (${SYNTHETIC})`, () => {
  const depot = { lat: 0.000001, lng: 0 };

  it("keeps a store pickup with no pin ahead of its drop-off and out of the mileage", () => {
    const store: SequenceStop = {
      id: "store",
      kind: "retail_store_pickup",
      lat: null,
      lng: null,
      units: 2,
      retailOrderId: "ord-bare",
      retailerId: "synth-retailer-a",
    };
    const drop: SequenceStop = {
      id: "drop",
      kind: "retail_dropoff",
      lat: 0.001,
      lng: 0.001,
      units: 2,
      retailOrderId: "ord-bare",
    };
    const onlyDrop = optimizeManifest({ depot, stops: [drop], capacity: { parcels: 5 } });
    const route = optimizeManifest({ depot, stops: [drop, store], capacity: { parcels: 5 } });
    const ids = route.sequence.map((s) => s.id);
    expect(ids.indexOf("store")).toBeLessThan(ids.indexOf("drop"));
    expect(route.distanceMiles).toBe(onlyDrop.distanceMiles);
    expect(route.sequence.filter((s) => isRoutableCoordinate(s.lat, s.lng)).map((s) => s.id)).toEqual(["drop"]);
    expect(route.loadProfile.every((leg) => leg.parcels >= 0)).toBe(true);
  });

  it("does not route or measure a legacy_default pin", () => {
    const legacy: SequenceStop = {
      id: "legacy",
      kind: "laundry_pickup",
      lat: 33.73,
      lng: -117.87,
      units: 1,
      coordSource: "legacy_default",
    };
    const real: SequenceStop = { id: "real", kind: "laundry_return", lat: 0.02, lng: 0.01, units: 1 };
    const only = optimizeManifest({ depot, stops: [real], capacity: undefined });
    const route = optimizeManifest({ depot, stops: [legacy, real], capacity: undefined });
    expect(isRoutableCoordinate(legacy.lat, legacy.lng, legacy.coordSource)).toBe(false);
    expect(route.distanceMiles).toBe(only.distanceMiles);
    expect(route.durationMinutes).toBe(only.durationMinutes);
    expect(route.sequence.map((s) => s.id)).toEqual(["real", "legacy"]);
    expect(route.violations).toEqual([]);
    expect(route.sequence).toHaveLength(2);
  });

  it("keeps a drop-off with no pin behind its store pickup", () => {
    const store: SequenceStop = {
      id: "store",
      kind: "retail_store_pickup",
      lat: 0.04,
      lng: 0.01,
      units: 1,
      retailOrderId: "ord-bare",
      retailerId: "synth-retailer-a",
    };
    const drop: SequenceStop = {
      id: "drop",
      kind: "retail_dropoff",
      lat: 0,
      lng: 0,
      units: 1,
      retailOrderId: "ord-bare",
    };
    const route = optimizeManifest({ depot, stops: [drop, store], capacity: { parcels: 5 } });
    const ids = route.sequence.map((s) => s.id);
    expect(ids).toEqual(["store", "drop"]);
    expect(route.distanceMiles).toBe(optimizeManifest({ depot, stops: [store], capacity: { parcels: 5 } }).distanceMiles);
  });

  it("excludes NaN and 0,0 from the measured route over seeded days", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const rnd = mulberry32(10_000 + seed);
      const stops: SequenceStop[] = [];
      const point = (): Pick<SequenceStop, "lat" | "lng"> => {
        const roll = rnd();
        if (roll < 0.2) return { lat: null, lng: null };
        if (roll < 0.3) return { lat: Number.NaN, lng: 1 };
        if (roll < 0.4) return { lat: 0, lng: 0 };
        return { lat: (rnd() - 0.5) * 0.2, lng: (rnd() - 0.5) * 0.2 };
      };
      const nOrders = 1 + Math.floor(rnd() * 3);
      for (let o = 0; o < nOrders; o++) {
        const retailOrderId = `ord-${seed}-${o}`;
        const retailers = 1 + Math.floor(rnd() * 2);
        let parcels = 0;
        for (let r = 0; r < retailers; r++) {
          const units = 1 + Math.floor(rnd() * 2);
          parcels += units;
          stops.push({
            id: `pu-${seed}-${o}-${r}`,
            kind: "retail_store_pickup",
            ...point(),
            units,
            retailOrderId,
            retailerId: `synth-retailer-${r}`,
          });
        }
        stops.push({
          id: `do-${seed}-${o}`,
          kind: "retail_dropoff",
          ...point(),
          units: parcels,
          retailOrderId,
        });
      }
      const route = optimizeManifest({ depot, stops, capacity: { parcels: 40, units: 80 } });
      const routable = stops.filter((s) => isRoutableCoordinate(s.lat, s.lng));
      const only = optimizeManifest({ depot, stops: routable, capacity: { parcels: 40, units: 80 } });
      expect(route.distanceMiles, `seed ${seed} miles`).toBe(only.distanceMiles);
      expect(route.sequence.filter((s) => isRoutableCoordinate(s.lat, s.lng)).map((s) => s.id), `seed ${seed} pins`).toEqual(
        only.sequence.map((s) => s.id),
      );
      expect(route.sequence.map((s) => s.id).sort(), `seed ${seed} visits`).toEqual(stops.map((s) => s.id).sort());
      const seen = new Map<string, number>();
      const need = new Map<string, number>();
      for (const stop of stops) {
        if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
          need.set(stop.retailOrderId, (need.get(stop.retailOrderId) ?? 0) + 1);
        }
      }
      for (const stop of route.sequence) {
        if (isRoutableCoordinate(stop.lat, stop.lng)) {
          expect(stop.lat === 0 && stop.lng === 0).toBe(false);
        }
        if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
          seen.set(stop.retailOrderId, (seen.get(stop.retailOrderId) ?? 0) + 1);
        }
        if (stop.kind === "retail_dropoff" && stop.retailOrderId) {
          expect(seen.get(stop.retailOrderId) ?? 0, `seed ${seed} ${stop.id}`).toBeGreaterThanOrEqual(need.get(stop.retailOrderId) ?? 0);
        }
      }
    }
  });
});
