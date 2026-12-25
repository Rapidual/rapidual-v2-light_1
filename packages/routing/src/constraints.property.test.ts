import { describe, expect, it } from "vitest";
import { precedenceOk } from "./constraints.ts";
import { optimizeRoute } from "./optimize.ts";
import { PILOT_DEPOT, PILOT_VEHICLE, ZIP_POINTS } from "./fixtures/ocPilot.ts";
import type { RoutingStop } from "./types.ts";

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const zips = Object.keys(ZIP_POINTS);

function point(next: () => number) {
  const zip = zips[Math.floor(next() * zips.length)]!;
  return ZIP_POINTS[zip]!;
}

describe("routing constraints", () => {
  it("keeps precedence, capacity flags, and a final WashHQ unload on seeded days", () => {
    const next = rng(20261228);
    for (let day = 0; day < 24; day++) {
      const stops: RoutingStop[] = [];
      const pairs = 1 + Math.floor(next() * 4);
      for (let i = 0; i < pairs; i++) {
        const store = point(next);
        const door = point(next);
        const order = `shop-${day}-${i}`;
        stops.push({
          id: `store-${day}-${i}`,
          kind: "retail_store_pickup",
          lat: store.lat,
          lng: store.lng,
          units: 1,
          shopOrderId: order,
        });
        stops.push({
          id: `drop-${day}-${i}`,
          kind: "retail_dropoff",
          lat: door.lat,
          lng: door.lng,
          units: 1,
          shopOrderId: order,
        });
      }
      const laundry = point(next);
      stops.push({
        id: `ret-${day}`,
        kind: "laundry_return",
        lat: laundry.lat,
        lng: laundry.lng,
        units: 2,
        orderId: `ord-${day}`,
        windowEndMin: 12 * 60,
      });
      stops.push({
        id: `pu-${day}`,
        kind: "laundry_pickup",
        lat: laundry.lat + 0.01,
        lng: laundry.lng,
        units: 2,
        orderId: `ord-${day}-p`,
        windowStartMin: 11 * 60,
        windowEndMin: 14 * 60,
      });
      const plan = optimizeRoute({
        depot: PILOT_DEPOT,
        stops,
        vehicle: PILOT_VEHICLE,
        serviceDate: "2026-12-28",
      });
      const ordered = plan.sequence
        .filter((stop) => stop.kind !== "depot_unload")
        .map((planned) => stops.find((stop) => stop.id === planned.id)!)
        .filter(Boolean);
      expect(precedenceOk(ordered)).toBe(true);
      expect(plan.sequence.at(-1)?.kind).toBe("depot_unload");
      expect(plan.sequence.at(-1)?.id).toBe("depot-return");
      for (const stop of plan.sequence) {
        expect(stop.loadBags).toBeLessThanOrEqual(PILOT_VEHICLE.bags);
        expect(stop.loadParcels).toBeLessThanOrEqual(PILOT_VEHICLE.parcels);
      }
      expect(plan.distanceMeters).toBeGreaterThan(0);
      expect(plan.matrixSource).toBe("fallback");
    }
  });

  it("marks a day infeasible when returns exceed bag capacity", () => {
    const here = ZIP_POINTS["92614"]!;
    const plan = optimizeRoute({
      depot: PILOT_DEPOT,
      vehicle: PILOT_VEHICLE,
      serviceDate: "2026-12-28",
      stops: [{
        id: "heavy",
        kind: "laundry_return",
        lat: here.lat,
        lng: here.lng,
        units: PILOT_VEHICLE.bags + 1,
        orderId: "big",
      }],
    });
    expect(plan.feasible).toBe(false);
    expect(plan.violations.some((violation) => violation.includes("capacity"))).toBe(true);
    expect(plan.sequence.at(-1)?.kind).toBe("depot_unload");
  });
});
