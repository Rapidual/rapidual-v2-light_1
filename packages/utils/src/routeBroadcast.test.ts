import { describe, expect, it } from "vitest";
import { openRouteIdsForDriver } from "./routeBroadcast.ts";

describe("openRouteIdsForDriver", () => {
  const today = "2026-06-01";
  const stops = [
    { assignedDriverId: "d1", serviceDate: today, status: "pending", routeId: "oc-santaana-central" },
    { assignedDriverId: "d1", serviceDate: today, status: "enroute", routeId: "oc-irvine-north" },
    { assignedDriverId: "d1", serviceDate: today, status: "completed", routeId: "oc-tustin-legacy" },
    { assignedDriverId: "d1", serviceDate: "2026-06-02", status: "pending", routeId: "oc-newport-coast" },
    { assignedDriverId: "d2", serviceDate: today, status: "pending", routeId: "oc-santaana-central" },
    { assignedDriverId: "d1", serviceDate: today, status: "pending", routeId: "  " },
    { assignedDriverId: "d1", serviceDate: today, status: "pending", routeId: null },
  ];

  it("returns today's open routes for the assigned driver", () => {
    expect(openRouteIdsForDriver(stops, "d1", today)).toEqual(["oc-irvine-north", "oc-santaana-central"]);
    expect(openRouteIdsForDriver(stops, "d2", today)).toEqual(["oc-santaana-central"]);
    expect(openRouteIdsForDriver(stops, "d1", "2026-06-02")).toEqual(["oc-newport-coast"]);
  });
});
