import { describe, expect, it } from "vitest";
import { dispatchDay, replayOcFleet } from "./dispatch.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import {
  assignStopsToHubs,
  DEFAULT_WASH_HUB,
  dispatchWithHubs,
  hubDispatchMiles,
  nearestHub,
  resolveHubCatalog,
} from "./hubs.ts";
import type { WashHub } from "./hubs.ts";

/** Fixture second hub at the Newport Beach 92660 centroid. Not a production location. */
const COAST_HUB: WashHub = {
  id: "washhq-coast",
  name: "WashHQ Coast",
  lat: 33.6184,
  lng: -117.9002,
  addressLine: "fixture coast hub",
  placeholder: true,
};

describe("hub catalog", () => {
  it("keeps Irvine 92614 as the only hub while the switch is off", () => {
    const catalog = resolveHubCatalog(
      [{ id: "washhq", name: "WashHQ", lat: 33.6846, lng: -117.851, address_line: "Irvine, CA 92614", is_placeholder: true }],
      { enabled: false },
    );
    expect(catalog.enabled).toBe(false);
    expect(catalog.hubs).toHaveLength(1);
    expect(catalog.primary).toMatchObject({ id: "washhq", addressLine: "Irvine, CA 92614", placeholder: true });
  });

  it("treats a second depot row as a hub only when the switch is on", () => {
    const rows = [
      { id: "washhq", lat: 33.6846, lng: -117.851, is_placeholder: true },
      { id: "washhq-coast", lat: COAST_HUB.lat, lng: COAST_HUB.lng, is_placeholder: true },
    ];
    expect(resolveHubCatalog(rows, { enabled: false }).hubs.map((hub) => hub.id)).toEqual(["washhq"]);
    const on = resolveHubCatalog(rows, { enabled: true });
    expect(on.enabled).toBe(true);
    expect(on.hubs.map((hub) => hub.id)).toEqual(["washhq", "washhq-coast"]);
  });

  it("falls back to the Irvine placeholder when depots have no pin", () => {
    const catalog = resolveHubCatalog([{ id: "washhq", lat: null, lng: null }], null);
    expect(catalog.primary).toEqual(DEFAULT_WASH_HUB);
  });

  it("assigns Newport stops to a coast hub and Irvine stops to WashHQ", () => {
    const day = ocPilotDay();
    const assigned = assignStopsToHubs(day.stops, [DEFAULT_WASH_HUB, COAST_HUB]);
    const coastIds = new Set((assigned.get("washhq-coast") ?? []).map((stop) => stop.id));
    expect(coastIds.has("ret-92661")).toBe(true);
    expect((assigned.get("washhq") ?? []).some((stop) => stop.id === "ret-92602")).toBe(true);
    expect(nearestHub({ lat: 33.6846, lng: -117.8412 }, [DEFAULT_WASH_HUB, COAST_HUB]).id).toBe("washhq");
    expect(nearestHub({ lat: 33.6184, lng: -117.9002 }, [DEFAULT_WASH_HUB, COAST_HUB]).id).toBe("washhq-coast");
  });
});

describe("hub-aware dispatch", () => {
  it("matches single-depot OC dispatch while multi-hub is off", () => {
    const day = ocPilotDay();
    const drivers = ["drv-a", "drv-b", "drv-c"].map((driverId) => ({ driverId, vehicle: PILOT_VEHICLE }));
    const plain = dispatchDay({
      serviceDate: day.serviceDate,
      depot: PILOT_DEPOT,
      stops: day.stops,
      drivers,
    });
    const hubs = dispatchWithHubs({
      serviceDate: day.serviceDate,
      stops: day.stops,
      drivers,
      hubs: [DEFAULT_WASH_HUB, COAST_HUB],
      multiHub: false,
    });
    expect(hubs.multiHub).toBe(false);
    expect(hubs.intakeUsed).toBe(plain.intakeUsed);
    expect(hubs.assignments.map((row) => row.stopIds)).toEqual(plain.assignments.map((row) => row.stopIds));
    expect(replayOcFleet()[0]?.miles).toBe(124.86);
  });

  it("routes each hub from its own depot when a second hub is configured", () => {
    const day = ocPilotDay();
    const drivers = ["drv-a", "drv-b"].map((driverId) => ({ driverId, vehicle: PILOT_VEHICLE }));
    const single = dispatchWithHubs({
      serviceDate: day.serviceDate,
      stops: day.stops,
      drivers,
      hubs: [DEFAULT_WASH_HUB],
      multiHub: false,
    });
    const split = dispatchWithHubs({
      serviceDate: day.serviceDate,
      stops: day.stops,
      drivers,
      hubs: [DEFAULT_WASH_HUB, COAST_HUB],
      multiHub: true,
    });
    expect(split.multiHub).toBe(true);
    expect(split.hubs).toHaveLength(2);
    expect(split.hubs.every((row) => row.driverIds.length > 0 || row.stopIds.length === 0)).toBe(true);
    expect(hubDispatchMiles(split)).toBeLessThan(hubDispatchMiles(single));
    expect(split.assignments.every((row) => row.plan.sequence.some((stop) => stop.kind === "depot_unload"))).toBe(true);
  });
});
