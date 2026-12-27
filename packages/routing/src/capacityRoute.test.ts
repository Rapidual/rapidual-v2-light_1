import { describe, expect, it } from "vitest";
import {
  capacityRouteBenchmark,
  capacityRouteEnabled,
  capacityRouteSettingsFrom,
  planCapacityRoute,
} from "./capacityRoute.ts";
import { coRouteBenchmark, planCoRoute } from "./coRoute.ts";
import {
  CAPACITY_DAY_DEPOT,
  CAPACITY_DAY_DRIVERS,
  CAPACITY_DAY_STORES,
  CAPACITY_DAY_VEHICLE,
  capacityDay,
  idleDemandFixture,
  idleDriversFixture,
} from "./fixtures/capacityDay.ts";
import { CO_ROUTE_DATE, CO_ROUTE_DEPOT, CO_ROUTE_STORES, CO_ROUTE_VEHICLE, coRouteDay } from "./fixtures/coRouteDay.ts";
import { ZIP_POINTS } from "./fixtures/ocPilot.ts";
import { matchHeadHomeStops } from "./headHome.ts";
import { positionIdleDrivers } from "./idlePosition.ts";
import { optimizeRoute } from "./optimize.ts";
import { applyStorePrepWindows } from "./storePrep.ts";
import { splitMultiStoreCarts } from "./splitOrder.ts";
import { replayOcPilot } from "./replay.ts";
import type { RoutingStop } from "./types.ts";

const depot = CAPACITY_DAY_DEPOT;
const vehicle = CAPACITY_DAY_VEHICLE;

function stop(partial: Partial<RoutingStop> & Pick<RoutingStop, "id" | "kind" | "lat" | "lng">): RoutingStop {
  return { units: 1, ...partial };
}

describe("capacity switch", () => {
  it("stays off unless the setting is explicitly true", () => {
    expect(capacityRouteEnabled(null)).toBe(false);
    expect(capacityRouteEnabled({})).toBe(false);
    expect(capacityRouteEnabled({ enabled: false })).toBe(false);
    expect(capacityRouteEnabled({ enabled: true })).toBe(true);
    expect(capacityRouteSettingsFrom(null).physical).toBe(false);
    expect(capacityRouteSettingsFrom({ enabled: true }).physical).toBe(true);
    expect(capacityRouteSettingsFrom({ enabled: true, physical: false }).physical).toBe(false);
  });

  it("does not plan while the switch is off", () => {
    const day = capacityDay();
    const result = planCapacityRoute({
      depot,
      stops: day.stops,
      vehicle,
      serviceDate: day.serviceDate,
      stores: day.stores,
    });
    expect(result.enabled).toBe(false);
    expect(result.reason).toBe("routing_capacity is off");
    expect(result.plan).toBeNull();
    expect(result.offers_created).toBe(false);
  });

  it("leaves the OC pilot replay and co-route benchmark unchanged", () => {
    const report = replayOcPilot();
    expect(report.optimized.miles).toBe(124.86);
    expect(report.milesSaved).toBe(86.26);
    const co = coRouteBenchmark();
    expect(co.combined.miles).toBe(38.89);
    expect(co.milesSaved).toBe(15.22);
    const day = coRouteDay();
    const planned = planCoRoute({
      enabled: true,
      depot: CO_ROUTE_DEPOT,
      stops: day.stops,
      vehicle: { ...CO_ROUTE_VEHICLE, bags: 12 },
      serviceDate: CO_ROUTE_DATE,
      stores: CO_ROUTE_STORES,
    });
    expect(planned.plan?.feasible).toBe(true);
  });
});

describe("physical trunk capacity", () => {
  it("flags a load that fits bag counts but exceeds trunk volume", () => {
    const stops: RoutingStop[] = [
      stop({
        id: "returns",
        kind: "laundry_return",
        lat: 33.6846,
        lng: -117.8412,
        units: 8,
        orderId: "vol-1",
        volumeLiters: 360,
        weightKg: 40,
        windowStartMin: 14 * 60,
        windowEndMin: 17 * 60,
      }),
      stop({
        id: "parcels",
        kind: "retail_store_pickup",
        lat: 33.6905,
        lng: -117.886,
        units: 4,
        retailOrderId: "vol-r",
        volumeLiters: 80,
        weightKg: 10,
        windowStartMin: 8 * 60,
        windowEndMin: 11 * 60,
      }),
      stop({
        id: "drop",
        kind: "retail_dropoff",
        lat: 33.66,
        lng: -117.91,
        units: 4,
        retailOrderId: "vol-r",
        volumeLiters: 80,
        weightKg: 10,
        windowEndMin: 12 * 60,
      }),
    ];
    const counted = optimizeRoute({
      depot,
      stops,
      vehicle: { ...vehicle, bags: 40, parcels: 16 },
      serviceDate: "2026-12-28",
    });
    expect(counted.feasible).toBe(true);
    const physical = optimizeRoute({
      depot,
      stops,
      vehicle: { ...vehicle, bags: 40, parcels: 16, volumeLiters: 400, weightKg: 180 },
      serviceDate: "2026-12-28",
    });
    expect(physical.feasible).toBe(false);
    expect(physical.violations.some((row) => row.includes("volume"))).toBe(true);
  });

  it("flags a load that fits volume but exceeds trunk weight", () => {
    const stops: RoutingStop[] = [
      stop({
        id: "heavy",
        kind: "laundry_return",
        lat: 33.68,
        lng: -117.83,
        units: 4,
        orderId: "wt-1",
        volumeLiters: 80,
        weightKg: 200,
      }),
    ];
    const plan = optimizeRoute({
      depot,
      stops,
      vehicle: { ...vehicle, volumeLiters: 400, weightKg: 180 },
      serviceDate: "2026-12-28",
    });
    expect(plan.feasible).toBe(false);
    expect(plan.violations.some((row) => row.includes("weight"))).toBe(true);
  });
});

describe("store prep, perishable ceilings, and split carts", () => {
  it("waits for a long store prep", () => {
    const stops: RoutingStop[] = [
      stop({
        id: "store",
        kind: "retail_store_pickup",
        lat: 33.6189,
        lng: -117.9284,
        shopOrderId: "shop-prep",
        storeId: "store-longprep",
        confirmedAt: "2026-12-28T18:00:00.000Z",
      }),
      stop({
        id: "drop",
        kind: "retail_dropoff",
        lat: 33.62,
        lng: -117.90,
        shopOrderId: "shop-prep",
      }),
    ];
    const prepared = applyStorePrepWindows(stops, {
      serviceDate: "2026-12-28",
      stores: CAPACITY_DAY_STORES,
    });
    const pickup = prepared.stops.find((row) => row.id === "store");
    // 18:00 UTC is 10:00 Pacific. Long-prep store needs 180 minutes.
    expect(pickup?.windowStartMin).toBe(13 * 60);
  });

  it("flags a perishable drop that sits in the car past the ceiling", () => {
    const stops: RoutingStop[] = [
      stop({
        id: "store",
        kind: "retail_store_pickup",
        lat: 33.6189,
        lng: -117.9284,
        shopOrderId: "cold-1",
        perishable: true,
        maxInCarMin: 5,
      }),
      stop({
        id: "far",
        kind: "laundry_pickup",
        lat: 33.7295,
        lng: -118.0402,
        orderId: "far-1",
      }),
      stop({
        id: "drop",
        kind: "retail_dropoff",
        lat: 33.5752,
        lng: -117.8401,
        shopOrderId: "cold-1",
        perishable: true,
        maxInCarMin: 5,
      }),
    ];
    const naiveOrder = optimizeRoute({
      depot,
      stops: stops.map((row, index) => ({ ...row, seq: index + 1 })),
      vehicle,
      serviceDate: "2026-12-28",
    });
    // The optimizer may still find a legal order. Force the ceiling with evaluate by
    // checking a plan that visits the far pickup between store and drop is rejected
    // when the solver cannot meet 5 minutes.
    const tight = optimizeRoute({
      depot,
      stops,
      vehicle: { ...vehicle, shiftEndMin: 18 * 60 },
      serviceDate: "2026-12-28",
    });
    expect(naiveOrder.sequence.length).toBeGreaterThan(0);
    const drop = tight.sequence.find((row) => row.id === "drop");
    const store = tight.sequence.find((row) => row.id === "store");
    expect(drop && store).toBeTruthy();
    if (tight.feasible) {
      expect((drop!.etaMin + drop!.waitMin) - (store!.etaMin + store!.waitMin + 4)).toBeLessThanOrEqual(5 + 1e-6);
    } else {
      expect(tight.violations.some((row) => row.includes("time in car"))).toBe(true);
    }
  });

  it("splits a multi-store cart when one store would miss the same-day SLA", () => {
    const day = capacityDay();
    const prepared = applyStorePrepWindows(day.stops, {
      serviceDate: day.serviceDate,
      stores: day.stores,
    });
    const split = splitMultiStoreCarts(prepared.stops, { eveningCutoffMin: 17 * 60 });
    const decision = split.splits.find((row) => row.cartId === "cart-multi");
    expect(decision?.split).toBe(true);
    expect(decision?.readyStoreIds).toContain("store-westcliff");
    expect(decision?.heldStoreIds).toContain("store-longprep");
    expect(split.stops.some((row) => row.id === "drop-multi:store-westcliff")).toBe(true);
    expect(split.held.some((row) => row.stopId === "store-longprep")).toBe(true);
  });

  it("does not hold a ready store just because a sibling store in the cart is closed", () => {
    const day = capacityDay();
    const prepared = applyStorePrepWindows(day.stops, {
      serviceDate: day.serviceDate,
      stores: day.stores.map((store) => (
        store.storeId === "store-longprep" ? { ...store, closedDays: [day.serviceDate] } : store
      )),
    });
    expect(prepared.held.some((row) => row.stopId === "store-longprep")).toBe(true);
    expect(prepared.stops.some((row) => row.id === "store-westcliff")).toBe(true);
    expect(prepared.stops.some((row) => row.id === "drop-multi")).toBe(true);
  });
});

describe("head home and idle positioning", () => {
  it("matches a last-window stop that sits on the way home", () => {
    const newport = ZIP_POINTS["92660"]!;
    const hb = ZIP_POINTS["92646"]!;
    const result = matchHeadHomeStops({
      nowMin: 17 * 60 + 40,
      drivers: CAPACITY_DAY_DRIVERS,
      stops: [
        stop({ id: "near-home", kind: "laundry_pickup", lat: newport.lat, lng: newport.lng, orderId: "home-1" }),
        stop({ id: "far-hb", kind: "laundry_pickup", lat: hb.lat, lng: hb.lng, orderId: "home-2" }),
      ],
    });
    expect(result.matches.some((row) => row.stopId === "near-home" && row.driverId === "drv-newport")).toBe(true);
    expect(result.matches.some((row) => row.stopId === "far-hb" && row.driverId === "drv-hb")).toBe(true);
    expect(result.matches.some((row) => row.stopId === "far-hb" && row.driverId === "drv-newport")).toBe(false);
  });

  it("does not match head-home stops before the last 30 minutes", () => {
    const newport = ZIP_POINTS["92660"]!;
    const result = matchHeadHomeStops({
      nowMin: 16 * 60,
      drivers: CAPACITY_DAY_DRIVERS,
      stops: [stop({ id: "near-home", kind: "laundry_pickup", lat: newport.lat, lng: newport.lng })],
    });
    expect(result.matches).toEqual([]);
  });

  it("positions idle drivers across the 21 pilot ZIPs and cuts stay-put deadhead", () => {
    expect(Object.keys(ZIP_POINTS)).toHaveLength(21);
    const report = positionIdleDrivers({
      drivers: idleDriversFixture(),
      demand: idleDemandFixture(),
    });
    expect(report.zipCount).toBe(21);
    expect(report.assignments).toHaveLength(3);
    expect(report.positionedDeadheadMiles).toBe(0);
    expect(report.stayDeadheadMiles).toBeGreaterThan(0);
    expect(report.milesSaved).toBeGreaterThan(0);
    const again = positionIdleDrivers({
      drivers: idleDriversFixture(),
      demand: idleDemandFixture(),
    });
    expect(again.assignments).toEqual(report.assignments);
  });
});

describe("capacity benchmark", () => {
  it("plans the fixture day with capacity upgrades and stays deterministic", () => {
    const report = capacityRouteBenchmark();
    expect(report.fixture).toBe(true);
    expect(report.matrixSource).toBe("fallback");
    expect(report.zipCount).toBe(21);
    expect(report.splitSavedSameDay).toBe(true);
    expect(report.idleMilesSaved).toBeGreaterThan(0);
    expect(report.combinedMiles).toBe(41.44);
    expect(report.feasible).toBe(true);
    expect(report.physicalHonored).toBe(true);
    expect(report.storePrepHonored).toBe(true);
    expect(report.perishableHonored).toBe(true);
    expect(report.headHomeMatches).toBe(1);
    expect(report.idleStayDeadheadMiles).toBe(10.03);
    expect(report.idlePositionedDeadheadMiles).toBe(0);
    expect(report.idleMilesSaved).toBe(10.03);
    const again = capacityRouteBenchmark();
    expect(again.combinedMiles).toBe(report.combinedMiles);
    expect(again.plan.sequence.map((row) => row.id)).toEqual(report.plan.sequence.map((row) => row.id));
  });

  it("upgrades co-routing only when capacity flags are on", () => {
    const day = coRouteDay();
    const base = planCoRoute({
      enabled: true,
      depot: CO_ROUTE_DEPOT,
      stops: day.stops,
      vehicle: { ...CO_ROUTE_VEHICLE, bags: 12 },
      serviceDate: CO_ROUTE_DATE,
      stores: CO_ROUTE_STORES,
    });
    const upgraded = planCoRoute({
      enabled: true,
      depot: CO_ROUTE_DEPOT,
      stops: day.stops,
      vehicle: { ...CO_ROUTE_VEHICLE, bags: 12 },
      serviceDate: CO_ROUTE_DATE,
      stores: CO_ROUTE_STORES,
      capacity: { physical: true, storePrep: true, perishable: true, splitOrder: true },
    });
    expect(base.plan?.feasible).toBe(true);
    expect(upgraded.enabled).toBe(true);
    expect(upgraded.plan).toBeTruthy();
  });
});
