import { describe, expect, it } from "vitest";
import { attachStoredPickupWindows, bookedPickupWindow, pickupWindowsFromSettings } from "./windows.ts";
import type { RoutingStop } from "./types.ts";

const settings = {
  windows: [
    { start: "08:00", end: "11:00" },
    { start: "11:00", end: "14:00" },
    { start: "14:00", end: "18:00" },
  ],
};

function stop(partial: Partial<RoutingStop> & Pick<RoutingStop, "id" | "kind">): RoutingStop {
  return { lat: 33.68, lng: -117.84, units: 1, ...partial };
}

describe("stored pickup windows", () => {
  it("reads the windows already stored in pickup settings", () => {
    expect(pickupWindowsFromSettings(settings)).toEqual([
      { startMin: 8 * 60, endMin: 11 * 60 },
      { startMin: 11 * 60, endMin: 14 * 60 },
      { startMin: 14 * 60, endMin: 18 * 60 },
    ]);
    expect(pickupWindowsFromSettings(null)).toEqual([]);
  });

  it("maps orders.scheduled_for to the window that contains that time", () => {
    const windows = pickupWindowsFromSettings(settings);
    expect(bookedPickupWindow("2026-12-29T19:00:00.000Z", windows)).toEqual({ startMin: 11 * 60, endMin: 14 * 60 });
    expect(bookedPickupWindow("2026-12-29T15:00:00.000Z", windows)).toBeNull();
  });

  it("does not invent a window for a return, a store stop, or an on-demand pickup", () => {
    const windows = pickupWindowsFromSettings(settings);
    const scheduledForByOrder = new Map([["ord-1", "2026-12-29T16:00:00.000Z"], ["ord-2", "2026-12-29T16:00:00.000Z"]]);
    const attached = attachStoredPickupWindows([
      stop({ id: "pu", kind: "laundry_pickup", orderId: "ord-1" }),
      stop({ id: "ret", kind: "laundry_return", orderId: "ord-1" }),
      stop({ id: "od", kind: "laundry_pickup", orderId: "ord-2" }),
      stop({ id: "drop", kind: "retail_dropoff", retailOrderId: "r1" }),
    ], {
      scheduledForByOrder,
      onDemandOrderIds: new Set(["ord-2"]),
      windows,
    });
    expect(attached[0]).toMatchObject({ windowStartMin: 8 * 60, windowEndMin: 11 * 60 });
    expect(attached[1]?.windowEndMin).toBeUndefined();
    expect(attached[2]?.windowEndMin).toBeUndefined();
    expect(attached[3]?.windowEndMin).toBeUndefined();
  });

  it("keeps a window the stop already has", () => {
    const attached = attachStoredPickupWindows([
      stop({ id: "pu", kind: "laundry_pickup", orderId: "ord-1", windowStartMin: 9 * 60, windowEndMin: 10 * 60 }),
    ], {
      scheduledForByOrder: new Map([["ord-1", "2026-12-29T16:00:00.000Z"]]),
      onDemandOrderIds: new Set(),
      windows: pickupWindowsFromSettings(settings),
    });
    expect(attached[0]).toMatchObject({ windowStartMin: 9 * 60, windowEndMin: 10 * 60 });
  });
});
