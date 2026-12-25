import { describe, expect, it } from "vitest";
import {
  applyCoRouteWindows,
  clockToMinutes,
  coRouteBenchmark,
  coRouteEnabled,
  coRouteSettingsFrom,
  driverTripCostCents,
  planCoRoute,
} from "./coRoute.ts";
import { CO_ROUTE_DATE, CO_ROUTE_DEPOT, CO_ROUTE_STORES, CO_ROUTE_VEHICLE, coRouteDay } from "./fixtures/coRouteDay.ts";
import { replayOcPilot } from "./replay.ts";
import type { RoutingStop } from "./types.ts";

const depot = CO_ROUTE_DEPOT;
const vehicle = CO_ROUTE_VEHICLE;

function stop(partial: Partial<RoutingStop> & Pick<RoutingStop, "id" | "kind" | "lat" | "lng">): RoutingStop {
  return { units: 1, ...partial };
}

describe("co-route switch", () => {
  it("stays off unless the setting is explicitly true", () => {
    expect(coRouteEnabled(null)).toBe(false);
    expect(coRouteEnabled({})).toBe(false);
    expect(coRouteEnabled({ enabled: false })).toBe(false);
    expect(coRouteEnabled({ enabled: true })).toBe(true);
    expect(coRouteSettingsFrom(null).eveningCutoffMin).toBe(17 * 60);
    expect(coRouteSettingsFrom(null).packLeadMinutes).toBe(30);
  });

  it("does not plan a combined route while the switch is off", () => {
    const day = coRouteDay();
    const result = planCoRoute({
      depot,
      stops: day.stops,
      vehicle,
      serviceDate: day.serviceDate,
      stores: day.stores,
    });
    expect(result.enabled).toBe(false);
    expect(result.reason).toBe("routing_coroute is off");
    expect(result.plan).toBeNull();
    expect(result.offers_created).toBe(false);
  });

  it("leaves the OC pilot replay unchanged", () => {
    const report = replayOcPilot();
    expect(report.optimized.miles).toBe(124.86);
    expect(report.milesSaved).toBe(86.26);
  });
});

describe("store hours, pack-ready, and the evening cutoff", () => {
  it("parses store clocks", () => {
    expect(clockToMinutes("10:00:00")).toBe(10 * 60);
    expect(clockToMinutes("17:00")).toBe(17 * 60);
    expect(clockToMinutes("bad")).toBeNull();
  });

  it("waits for the store to open and for the order to be pack-ready", () => {
    const stops: RoutingStop[] = [
      stop({
        id: "store",
        kind: "retail_store_pickup",
        lat: 33.6189,
        lng: -117.9284,
        shopOrderId: "shop-1",
        storeId: "store-westcliff",
        confirmedAt: "2026-12-28T18:10:00.000Z",
      }),
      stop({
        id: "drop",
        kind: "retail_dropoff",
        lat: 33.62,
        lng: -117.90,
        shopOrderId: "shop-1",
      }),
    ];
    const prepared = applyCoRouteWindows(stops, {
      serviceDate: CO_ROUTE_DATE,
      stores: CO_ROUTE_STORES,
    });
    const pickup = prepared.stops.find((row) => row.id === "store");
    // 18:10 UTC is 10:10 Pacific. Pack-ready is 30 minutes later, after the 10:00 open.
    expect(pickup?.windowStartMin).toBe(10 * 60 + 40);
    expect(pickup?.windowEndMin).toBe(17 * 60);
    const plan = planCoRoute({
      enabled: true,
      depot,
      stops,
      vehicle,
      serviceDate: CO_ROUTE_DATE,
      stores: CO_ROUTE_STORES,
    });
    const planned = plan.plan?.sequence.find((row) => row.id === "store");
    expect(planned).toBeTruthy();
    expect((planned!.etaMin + planned!.waitMin) + 1e-6).toBeGreaterThanOrEqual(10 * 60 + 40);
    expect(plan.plan?.feasible).toBe(true);
  });

  it("holds a store pickup that cannot start before the 5 PM cutoff", () => {
    const stops: RoutingStop[] = [
      stop({
        id: "late-store",
        kind: "retail_store_pickup",
        lat: 33.6412,
        lng: -117.9181,
        shopOrderId: "shop-late",
        storeId: "store-east17",
        packReadyMin: 17 * 60 + 5,
      }),
      stop({
        id: "late-drop",
        kind: "retail_dropoff",
        lat: 33.6595,
        lng: -117.9108,
        shopOrderId: "shop-late",
      }),
      stop({
        id: "pu",
        kind: "laundry_pickup",
        lat: 33.6846,
        lng: -117.8412,
        orderId: "ord-1",
        windowStartMin: 14 * 60,
        windowEndMin: 17 * 60,
      }),
    ];
    const result = planCoRoute({
      enabled: true,
      depot,
      stops,
      vehicle,
      serviceDate: CO_ROUTE_DATE,
      stores: CO_ROUTE_STORES,
    });
    expect(result.held.map((row) => row.stopId).sort()).toEqual(["late-drop", "late-store"]);
    expect(result.held[0]?.reason).toBe("pack-ready after evening cutoff");
    expect(result.plan?.sequence.some((row) => row.id === "pu")).toBe(true);
    expect(result.plan?.sequence.some((row) => row.id === "late-store")).toBe(false);
  });

  it("holds a closed store and still routes laundry", () => {
    const day = coRouteDay();
    const result = planCoRoute({
      enabled: true,
      depot,
      stops: day.stops,
      vehicle,
      serviceDate: day.serviceDate,
      stores: day.stores.map((store) => (
        store.storeId === "store-westcliff" ? { ...store, closedDays: [day.serviceDate] } : store
      )),
    });
    expect(result.held.some((row) => row.stopId === "store-westcliff" && row.reason === "store closed")).toBe(true);
    expect(result.plan?.sequence.some((row) => row.kind === "laundry_pickup")).toBe(true);
    expect(result.plan?.sequence.some((row) => row.id === "store-westcliff")).toBe(false);
  });
});

describe("combined retail and laundry co-routing", () => {
  it("batches store pickups with laundry pickups, returns, and a WashHQ hub run", () => {
    const day = coRouteDay();
    const result = planCoRoute({
      enabled: true,
      depot,
      stops: day.stops,
      vehicle: { ...vehicle, bags: 12 },
      serviceDate: day.serviceDate,
      stores: day.stores,
    });
    expect(result.enabled).toBe(true);
    expect(result.held).toEqual([]);
    const kinds = new Set(result.plan?.sequence.map((row) => row.kind));
    expect(kinds.has("laundry_pickup")).toBe(true);
    expect(kinds.has("laundry_return")).toBe(true);
    expect(kinds.has("retail_store_pickup")).toBe(true);
    expect(kinds.has("retail_dropoff")).toBe(true);
    expect(kinds.has("depot_unload")).toBe(true);
    const ids = result.plan!.sequence.filter((row) => row.kind !== "depot_unload").map((row) => row.id);
    expect(ids.indexOf("store-westcliff")).toBeLessThan(ids.indexOf("drop-westcliff"));
    expect(ids.indexOf("store-east17")).toBeLessThan(ids.indexOf("drop-east17"));
    const again = planCoRoute({
      enabled: true,
      depot,
      stops: day.stops,
      vehicle: { ...vehicle, bags: 12 },
      serviceDate: day.serviceDate,
      stores: day.stores,
    });
    expect(again.plan?.sequence.map((row) => row.id)).toEqual(result.plan?.sequence.map((row) => row.id));
  });
});

describe("co-route benchmark", () => {
  it("saves miles and driver cost versus separate laundry and store trips", () => {
    const report = coRouteBenchmark();
    expect(report.fixture).toBe(true);
    expect(report.matrixSource).toBe("fallback");
    expect(report.combined.feasible).toBe(true);
    expect(report.laundryOnly.feasible).toBe(true);
    expect(report.retailOnly.feasible).toBe(true);
    expect(report.storeHoursHonored).toBe(true);
    expect(report.packReadyHonored).toBe(true);
    expect(report.eveningCutoffHonored).toBe(true);
    expect(report.hubRuns).toBeGreaterThan(0);
    expect(report.combined.miles).toBeGreaterThan(0);
    expect(report.milesSaved).toBeGreaterThan(0);
    expect(report.costSavedCents).toBeGreaterThan(0);
    expect(report.separateCostCents).toBe(report.laundryOnly.costCents + report.retailOnly.costCents);
    expect(report.combinedCostCents).toBe(driverTripCostCents(report.combined.miles, report.combined.minutes));
    expect(report.milesSaved).toBe(Number((
      report.laundryOnly.miles + report.retailOnly.miles - report.combined.miles
    ).toFixed(2)));
    expect(report.combined.miles).toBe(38.89);
    expect(report.laundryOnly.miles).toBe(34.77);
    expect(report.retailOnly.miles).toBe(19.34);
    expect(report.milesSaved).toBe(15.22);
    expect(report.minutesSaved).toBe(198.15);
    expect(report.separateCostCents).toBe(22425);
    expect(report.combinedCostCents).toBe(14631);
    expect(report.costSavedCents).toBe(7794);
  });
});
