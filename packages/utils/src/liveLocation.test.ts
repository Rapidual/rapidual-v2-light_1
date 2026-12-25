import { describe, expect, it } from "vitest";
import { driverLocationPayload, headingTo, readDriverLocation } from "./liveLocation.ts";

const here = { lat: 33.6189, lng: -117.8735 };
const door = { lat: 33.6489, lng: -117.8735 };
const stop = { ...door, kind: "laundry_pickup", stopStatus: "enroute", orderId: "ord-1" };

describe("driver location", () => {
  it("never invents a position", () => {
    expect(driverLocationPayload(null, { orderId: "ord-1", ...door })).toBeNull();
  });

  it("sends the stop being driven to, and never minutes from a straight line", () => {
    const next = headingTo([{ ...stop, stopStatus: "completed", orderId: "ord-0" }, stop, { ...stop, stopStatus: "pending", orderId: "ord-2" }]);
    expect(next?.orderId).toBe("ord-1");
    expect(driverLocationPayload(here, next)).toEqual({ ...here, gps: true, nextOrderId: "ord-1" });
  });

  it("names no order before a stop is started, or on the way to a store", () => {
    expect(headingTo([{ ...stop, stopStatus: "pending" }])).toBeNull();
    expect(headingTo([{ ...stop, kind: "retail_store_pickup" }])).toBeNull();
    expect(driverLocationPayload(here, null)).toMatchObject({ nextOrderId: null });
  });
});

describe("what a customer may see", () => {
  it("drops positions from builds that could make them up", () => {
    expect(readDriverLocation({ ...here, etaMinutes: 0 })).toBeNull();
    expect(readDriverLocation({ ...here, etaMinutes: 40, stage: "washing" })).toBeNull();
  });
  it.each([null, "x", { gps: true }, { gps: true, lat: 91, lng: 0 }, { gps: true, lat: Number.NaN, lng: 0 }])("rejects %j", (bad) => {
    expect(readDriverLocation(bad)).toBeNull();
  });
  it("ignores the straight-line minutes older driver builds still send", () => {
    expect(readDriverLocation({ ...here, gps: true, nextOrderId: "o", etaMinutes: 9 })).toEqual({ ...here, gps: true, nextOrderId: "o" });
  });
  it("round trips a real fix", () => {
    const sent = driverLocationPayload(here, { orderId: "ord-1", ...door });
    expect(readDriverLocation(sent)).toEqual(sent);
  });
});
