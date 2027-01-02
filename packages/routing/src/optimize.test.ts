import { describe, expect, it } from "vitest";
import { isDrivingDay, returnDate } from "./calendar.ts";
import { precedenceOk } from "./constraints.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE, ZIP_POINTS } from "./fixtures/ocPilot.ts";
import { rankInsertion } from "./insert.ts";
import { customerImpactReady, milesSaved } from "./metrics.ts";
import { naivePlan, optimizeRoute } from "./optimize.ts";
import { replayOcPilot } from "./replay.ts";
import type { RoutingStop } from "./types.ts";

const depot = PILOT_DEPOT;
const vehicle = PILOT_VEHICLE;

function stop(partial: Partial<RoutingStop> & Pick<RoutingStop, "id" | "kind" | "lat" | "lng">): RoutingStop {
  return { units: 1, ...partial };
}

describe("calendar locks", () => {
  it("drives Saturday, and stays closed on Christmas and New Year", () => {
    expect(isDrivingDay("2026-12-26")).toBe(true);
    expect(isDrivingDay("2026-12-25")).toBe(false);
    expect(isDrivingDay("2027-01-01")).toBe(false);
    expect(isDrivingDay("2026-12-31")).toBe(true);
    expect(isDrivingDay("2026-12-28")).toBe(true);
  });

  it("returns laundry the next day, and skips a closed day", () => {
    expect(returnDate("2026-12-24")).toBe("2026-12-26");
    expect(returnDate("2026-12-31")).toBe("2027-01-02");
  });
});

describe("optimizeRoute", () => {
  const mixed: RoutingStop[] = [
    stop({ id: "ret-a", kind: "laundry_return", lat: 33.68, lng: -117.83, units: 2, orderId: "o1", windowEndMin: 12 * 60 }),
    stop({ id: "pu-b", kind: "laundry_pickup", lat: 33.70, lng: -117.82, units: 2, orderId: "o2", windowStartMin: 11 * 60, windowEndMin: 14 * 60 }),
    stop({ id: "st-c", kind: "retail_store_pickup", lat: 33.6905, lng: -117.886, units: 1, retailOrderId: "r1" }),
    stop({ id: "dr-c", kind: "retail_dropoff", lat: 33.66, lng: -117.91, units: 1, retailOrderId: "r1", windowEndMin: 17 * 60 }),
  ];

  it("keeps a marketplace store pickup before its drop", () => {
    const shop: RoutingStop[] = [
      stop({ id: "drop", kind: "retail_dropoff", lat: 33.66, lng: -117.91, units: 1, shopOrderId: "shop-1", seq: 1 }),
      stop({ id: "store", kind: "retail_store_pickup", lat: 33.6905, lng: -117.886, units: 1, shopOrderId: "shop-1", seq: 2 }),
    ];
    const plan = optimizeRoute({ depot, stops: shop, vehicle, serviceDate: "2026-12-28" });
    const ids = plan.sequence.filter((s) => s.kind !== "depot_unload").map((s) => s.id);
    expect(ids.indexOf("store")).toBeLessThan(ids.indexOf("drop"));
  });

  it("keeps store pickup before the drop and is deterministic", () => {
    const input = { depot, stops: mixed, vehicle, serviceDate: "2026-12-28" };
    const a = optimizeRoute(input);
    const b = optimizeRoute(input);
    expect(a.sequence.map((s) => s.id)).toEqual(b.sequence.map((s) => s.id));
    const ids = a.sequence.filter((s) => s.kind !== "depot_unload").map((s) => s.id);
    expect(ids.indexOf("st-c")).toBeLessThan(ids.indexOf("dr-c"));
    expect(precedenceOk(mixed.filter((s) => ids.includes(s.id)).sort((x, y) => ids.indexOf(x.id) - ids.indexOf(y.id)))).toBe(true);
    expect(a.distanceMeters).toBeGreaterThan(0);
    expect(a.sequence.every((s) => s.etaMin >= vehicle.shiftStartMin - 1e-6)).toBe(true);
    expect(a.sequence.at(-1)?.kind).toBe("depot_unload");
    expect(a.sequence.at(-1)?.id).toBe("depot-return");
    expect(a.sequence.at(-1)?.etaMin).toBeGreaterThan(a.sequence.at(-2)?.etaMin ?? 0);
  });

  it("flags capacity when returns already fill the van", () => {
    const heavy = [stop({ id: "ret", kind: "laundry_return", lat: 33.68, lng: -117.83, units: 50, orderId: "big" })];
    const plan = optimizeRoute({ depot, stops: heavy, vehicle, serviceDate: "2026-12-28" });
    expect(plan.feasible).toBe(false);
    expect(plan.violations.some((v) => v.includes("capacity"))).toBe(true);
  });

  it("does not beat naive on a single stop", () => {
    const one = [stop({ id: "only", kind: "laundry_pickup", lat: 33.7, lng: -117.82, units: 1 })];
    const opt = optimizeRoute({ depot, stops: one, vehicle, serviceDate: "2026-12-28" });
    const naive = naivePlan({ depot, stops: one, vehicle, serviceDate: "2026-12-28" });
    expect(opt.distanceMeters).toBeCloseTo(naive.distanceMeters, 5);
  });
});

describe("golden OC fixtures", () => {
  it("covers all 21 pilot ZIPs", () => {
    expect(Object.keys(ZIP_POINTS)).toHaveLength(21);
  });

  it("optimizes the mixed pilot day and beats or matches naive miles", () => {
    const report = replayOcPilot();
    expect(report.optimized.stops).toBeGreaterThan(20);
    expect(report.optimized.miles).toBeGreaterThan(0);
    expect(report.optimized.miles).toBeLessThanOrEqual(report.naive.miles + 0.05);
    expect(report.optimized.onTimePct).toBeGreaterThanOrEqual((report.naive.onTimePct ?? 0) - 0.1);
    expect(report.optimized.lateStops).toBe(0);
  });

  it("flags a fixture return whose window closes before the van can arrive", () => {
    const here = ZIP_POINTS["92649"]!;
    const plan = optimizeRoute({
      depot,
      vehicle,
      serviceDate: "2026-12-28",
      stops: [stop({
        id: "ret-closed",
        kind: "laundry_return",
        lat: here.lat,
        lng: here.lng,
        units: 2,
        orderId: "ord-closed",
        windowStartMin: 8 * 60,
        windowEndMin: 8 * 60 + 1,
        zip: "92649",
      })],
    });
    expect(plan.lateStops).toBe(1);
    expect(plan.lateWindows).toEqual([{
      id: "ret-closed",
      lateMin: plan.sequence.find((row) => row.id === "ret-closed")!.lateMin,
      windowEndMin: 8 * 60 + 1,
      infeasible: true,
    }]);
  });

  it("every fixture ZIP is on the pilot day", () => {
    const day = ocPilotDay();
    const zips = new Set(day.stops.map((s) => s.zip));
    for (const zip of Object.keys(ZIP_POINTS)) expect(zips.has(zip)).toBe(true);
  });
});

describe("property: random OC days", () => {
  function rng(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0x100000000;
    };
  }

  it("never drops a stop, never breaks precedence, and stays deterministic", () => {
    const rand = rng(20261224);
    const zips = Object.values(ZIP_POINTS);
    for (let n = 0; n < 25; n++) {
      const count = 4 + Math.floor(rand() * 6);
      const stops: RoutingStop[] = [];
      for (let i = 0; i < count; i++) {
        const p = zips[Math.floor(rand() * zips.length)]!;
        stops.push(stop({
          id: `p${n}-${i}`,
          kind: "laundry_pickup",
          lat: p.lat,
          lng: p.lng,
          units: 1,
          orderId: `o${n}-${i}`,
          seq: i + 1,
        }));
      }
      const retail = zips[Math.floor(rand() * zips.length)]!;
      stops.push(stop({ id: `st-${n}`, kind: "retail_store_pickup", lat: 33.6905, lng: -117.886, units: 1, retailOrderId: `r${n}`, seq: 90 }));
      stops.push(stop({ id: `dr-${n}`, kind: "retail_dropoff", lat: retail.lat, lng: retail.lng, units: 1, retailOrderId: `r${n}`, seq: 91 }));
      const input = { depot, stops, vehicle, serviceDate: "2026-12-28" };
      const a = optimizeRoute(input);
      const b = optimizeRoute(input);
      const ids = a.sequence.filter((s) => s.kind !== "depot_unload").map((s) => s.id);
      expect(new Set(ids).size).toBe(stops.length);
      expect(ids.indexOf(`st-${n}`)).toBeLessThan(ids.indexOf(`dr-${n}`));
      expect(a.sequence.map((s) => s.id)).toEqual(b.sequence.map((s) => s.id));
      expect(a.peakBags).toBeLessThanOrEqual(vehicle.bags);
      expect(a.peakParcels).toBeLessThanOrEqual(vehicle.parcels);
    }
  });
});

describe("insertion ranking", () => {
  const liveStops: RoutingStop[] = [
    stop({ id: "ret-a", kind: "laundry_return", lat: 33.68, lng: -117.83, units: 2, orderId: "o1" }),
    stop({ id: "pu-b", kind: "laundry_pickup", lat: 33.70, lng: -117.82, units: 1, orderId: "o2" }),
  ];
  const plan = optimizeRoute({ depot, stops: liveStops, vehicle, serviceDate: "2026-12-28" });
  const live = {
    driverId: "drv-1",
    plan,
    stops: liveStops,
    vehicle,
    depot,
    serviceDate: "2026-12-28",
  };

  it("returns no offers while the flag is off", () => {
    const result = rankInsertion({
      enabled: false,
      candidate: { kind: "laundry_on_demand", stops: [stop({ id: "od", kind: "laundry_pickup", lat: 33.69, lng: -117.84, units: 1 })] },
      routes: [live],
    });
    expect(result.enabled).toBe(false);
    expect(result.offers).toEqual([]);
  });

  it("ranks a nearby pickup when the flag is on", () => {
    const result = rankInsertion({
      enabled: true,
      candidate: { kind: "laundry_on_demand", stops: [stop({ id: "od", kind: "laundry_pickup", lat: 33.691, lng: -117.831, units: 1, windowEndMin: 20 * 60 })] },
      routes: [live],
    });
    expect(result.enabled).toBe(true);
    expect(result.offers).toHaveLength(1);
    expect(result.offers[0]?.driverId).toBe("drv-1");
    expect(result.offers[0]?.addedMinutes).toBeGreaterThanOrEqual(0);
  });
});

describe("metrics", () => {
  it("computes miles saved and hides customer impact on the placeholder depot", () => {
    expect(milesSaved(16093.44, 16093.44, 16093.44)).toBeCloseTo(10, 5);
    expect(customerImpactReady(true)).toBe(false);
    expect(customerImpactReady(false)).toBe(true);
  });
});
