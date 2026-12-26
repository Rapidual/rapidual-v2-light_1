import { describe, expect, it } from "vitest";
import { pickBranches, pointsFor, routesFor, type Branch } from "./pickBranch.ts";

const DEPOT = { lat: 33.68, lng: -117.83 };
const DOOR = { lat: 33.62, lng: -117.87 };
/** Made-up branches. One is a little nearer the door. One is on the driver's way. */
const near: Branch = { chainId: "one", storeId: "near", lat: 33.615, lng: -117.885 };
const onTheWay: Branch = { chainId: "one", storeId: "on-the-way", lat: 33.65, lng: -117.85 };
const far: Branch = { chainId: "one", storeId: "far", lat: 33.73, lng: -118.0 };
const laundry = (id: string, lat: number, lng: number) => ({ id, kind: "laundry_pickup" as const, lat, lng, units: 2, orderId: id, seq: 1 });

describe("which branch", () => {
  it("takes the one on the way in from WashHQ, not the one nearest the door", () => {
    expect(pickBranches(["one"], [near, onTheWay, far], DOOR, routesFor([], DEPOT, "2027-01-05"))?.branches).toEqual({ one: "on-the-way" });
  });
  it("follows the laundry: a driver already going past a branch wins", () => {
    const routes = routesFor([{ driverId: "west", stop: laundry("a", 33.731, -118.001) }, { driverId: "west", stop: laundry("b", DOOR.lat, DOOR.lng) }], DEPOT, "2027-01-05");
    const picked = pickBranches(["one"], [near, far], DOOR, routes);
    expect(picked).toMatchObject({ branches: { one: "far" }, driverId: "west" });
    // Practically nothing, because the driver was going to both ends of it.
    expect(picked!.addedMeters).toBeLessThan(500);
  });
  it("chooses two retailers together, not one at a time", () => {
    const beside: Branch = { chainId: "two", storeId: "beside", lat: 33.651, lng: -117.851 }, away: Branch = { chainId: "two", storeId: "away", lat: 33.6, lng: -118.02 };
    expect(pickBranches(["one", "two"], [near, onTheWay, away, beside], DOOR, routesFor([], DEPOT, "2027-01-05"))?.branches).toEqual({ one: "on-the-way", two: "beside" });
  });
  it("uses the road, when it's given the road", () => {
    const routes = routesFor([], DEPOT, "2027-01-05");
    const ids = pointsFor(routes[0]!, [near, onTheWay], DOOR).map((p) => p.id);
    // On a map the second is on the way. By road there's a bay in between.
    const distanceM = ids.map((a) => ids.map((b) => (a === b ? 0 : a === "on-the-way" || b === "on-the-way" ? 20_000 : 3_000)));
    const matrix = { ids, distanceM, durationSec: distanceM.map((r) => r.map((m) => m / 10)), source: "mapbox" as const };
    expect(pickBranches(["one"], [near, onTheWay], DOOR, routes, { nobody: matrix })?.branches).toEqual({ one: "near" });
  });
  it("has no answer when a retailer has nowhere open", () => {
    expect(pickBranches(["one", "two"], [near], DOOR, routesFor([], DEPOT, "2027-01-05"))).toBeNull();
    expect(pickBranches([], [], DOOR, routesFor([], DEPOT, "2027-01-05"))).toBeNull();
  });
  it("gives the same answer whatever order it's asked in", () => {
    const twin: Branch = { ...onTheWay, storeId: "a-twin" }, routes = routesFor([], DEPOT, "2027-01-05");
    expect(pickBranches(["one"], [onTheWay, twin], DOOR, routes)).toEqual(pickBranches(["one"], [twin, onTheWay], DOOR, routes));
  });
});
