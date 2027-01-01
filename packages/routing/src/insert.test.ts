import { describe, expect, it } from "vitest";
import { PILOT_DEPOT, PILOT_VEHICLE, ZIP_POINTS } from "./fixtures/ocPilot.ts";
import { insertionRankScore, rankInsertion, routeEfficiency } from "./insert.ts";
import { optimizeRoute } from "./optimize.ts";
import type { LiveRoute, RoutingStop } from "./types.ts";

const depot = PILOT_DEPOT;
const vehicle = PILOT_VEHICLE;

function stop(partial: Partial<RoutingStop> & Pick<RoutingStop, "id" | "kind" | "lat" | "lng">): RoutingStop {
  return { units: 1, ...partial };
}

function live(driverId: string, stops: RoutingStop[]): LiveRoute {
  return {
    driverId,
    plan: optimizeRoute({ depot, stops, vehicle, serviceDate: "2026-12-28" }),
    stops,
    vehicle,
    depot,
    serviceDate: "2026-12-28",
  };
}

describe("insertion offer ranking", () => {
  const nearby = live("drv-near", [
    stop({ id: "pu-near", kind: "laundry_pickup", lat: ZIP_POINTS["92612"]!.lat, lng: ZIP_POINTS["92612"]!.lng, units: 1, orderId: "n2", windowEndMin: 16 * 60 }),
  ]);
  const far = live("drv-far", [
    stop({ id: "pu-far", kind: "laundry_pickup", lat: ZIP_POINTS["92649"]!.lat, lng: ZIP_POINTS["92649"]!.lng, units: 1, orderId: "f2", windowEndMin: 16 * 60 }),
  ]);
  const pickup = stop({
    id: "od-irvine",
    kind: "laundry_pickup",
    lat: ZIP_POINTS["92612"]!.lat,
    lng: ZIP_POINTS["92612"]!.lng,
    units: 1,
    orderId: "od1",
    windowEndMin: 20 * 60,
  });

  it("returns no offers while the flag is off", () => {
    const result = rankInsertion({
      enabled: false,
      candidate: { kind: "laundry_on_demand", stops: [pickup] },
      routes: [nearby, far],
    });
    expect(result.enabled).toBe(false);
    expect(result.offers).toEqual([]);
    expect(result.reason).toBe("routing_insertion is off");
  });

  it("ranks the nearby Irvine fixture route ahead of the Huntington Beach fixture route", () => {
    const result = rankInsertion({
      enabled: true,
      candidate: { kind: "laundry_on_demand", stops: [pickup] },
      routes: [far, nearby],
    });
    expect(result.enabled).toBe(true);
    expect(result.offers.map((offer) => offer.driverId)).toEqual(["drv-near", "drv-far"]);
    const [best, other] = result.offers;
    expect(best?.feasible).toBe(true);
    expect(other?.feasible).toBe(false);
    expect(best!.rankScore).toBeLessThan(other!.rankScore);
    expect(best!.routeEfficiency).toBeGreaterThan(other!.routeEfficiency);
    expect(best!.addedMinutes).toBeGreaterThanOrEqual(0);
    expect(best!.addedMinutes).toBeLessThanOrEqual(10);
    expect(other!.addedMinutes).toBeGreaterThan(10);
    expect(best!.onTimeRisk).toBeGreaterThanOrEqual(0);
    expect(best!.onTimeRisk).toBeLessThanOrEqual(1);
  });

  it("scores added minutes, on-time risk, and route efficiency together", () => {
    expect(routeEfficiency(0)).toBe(1);
    expect(routeEfficiency(1609.344)).toBeCloseTo(0.5, 5);
    expect(insertionRankScore(4, 0, 1)).toBe(4);
    expect(insertionRankScore(4, 1, 1)).toBe(14);
    expect(insertionRankScore(4, 0, 0)).toBe(14);
  });

  it("keeps a store pickup before its drop and the current stop first", () => {
    const current = stop({
      id: "now",
      kind: "laundry_return",
      lat: ZIP_POINTS["92604"]!.lat,
      lng: ZIP_POINTS["92604"]!.lng,
      units: 1,
      orderId: "cur",
      status: "enroute",
      seq: 1,
    });
    const route = live("drv-live", [current]);
    const result = rankInsertion({
      enabled: true,
      candidate: {
        kind: "store_order",
        stops: [
          stop({ id: "drop", kind: "retail_dropoff", lat: ZIP_POINTS["92660"]!.lat, lng: ZIP_POINTS["92660"]!.lng, units: 1, shopOrderId: "shop-9" }),
          stop({ id: "store", kind: "retail_store_pickup", lat: ZIP_POINTS["92626"]!.lat, lng: ZIP_POINTS["92626"]!.lng, units: 1, shopOrderId: "shop-9" }),
        ],
      },
      routes: [route],
    });
    const ids = result.offers[0]?.sequenceIds ?? [];
    expect(ids[0]).toBe("now");
    expect(ids.indexOf("store")).toBeGreaterThan(-1);
    expect(ids.indexOf("store")).toBeLessThan(ids.indexOf("drop"));
  });

  it("marks a route infeasible when the insertion adds more than the minute cap", () => {
    const result = rankInsertion({
      enabled: true,
      maxAddedMinutes: 0,
      candidate: { kind: "laundry_on_demand", stops: [pickup] },
      routes: [far],
    });
    expect(result.offers[0]?.feasible).toBe(false);
    expect(result.offers[0]?.reason).toMatch(/over 0/);
  });
});
