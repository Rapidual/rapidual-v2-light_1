import { describe, expect, it } from "vitest";
import { driveMinutes, driverLocationPayload, headingTo, readDriverLocation } from "./liveLocation.ts";

const here = { lat: 33.6189, lng: -117.8735 };
const door = { lat: 33.6489, lng: -117.8735 };
const stop = { ...door, kind: "laundry_pickup", stopStatus: "enroute", orderId: "ord-1" };

describe("driver location", () => {
  it("never invents a position", () => {
    expect(driverLocationPayload(null, { orderId: "ord-1", ...door })).toBeNull();
  });

  it("sends the time to the stop being driven to, not the whole route", () => {
    const next = headingTo([{ ...stop, stopStatus: "completed", orderId: "ord-0" }, stop, { ...stop, stopStatus: "pending", orderId: "ord-2" }]);
    expect(next?.orderId).toBe("ord-1");
    // 2.07 miles straight, 1.3 for streets, 18 mph.
    expect(driverLocationPayload(here, next)).toEqual({ ...here, gps: true, nextOrderId: "ord-1", etaMinutes: 9 });
  });

  it("sends no arrival time before a stop is started, or on the way to a store", () => {
    expect(headingTo([{ ...stop, stopStatus: "pending" }])).toBeNull();
    expect(headingTo([{ ...stop, kind: "retail_store_pickup" }])).toBeNull();
    expect(driverLocationPayload(here, null)).toMatchObject({ nextOrderId: null, etaMinutes: null });
  });

  it("sends no time to a stop that has no coordinates", () => {
    expect(driverLocationPayload(here, { orderId: "ord-1", lat: 0, lng: 0 })?.etaMinutes).toBeNull();
    expect(driverLocationPayload(here, { orderId: "ord-1", lat: null, lng: null })).toMatchObject({ nextOrderId: "ord-1", etaMinutes: null });
  });

  it("is never zero minutes", () => {
    expect(driveMinutes(here, here)).toBe(1);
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
  it("treats a zero or missing time as unknown, not as arriving", () => {
    expect(readDriverLocation({ ...here, gps: true, nextOrderId: "o", etaMinutes: 0 })?.etaMinutes).toBeNull();
    expect(readDriverLocation({ ...here, gps: true })).toMatchObject({ nextOrderId: null, etaMinutes: null });
  });
  it("round trips a real fix", () => {
    const sent = driverLocationPayload(here, { orderId: "ord-1", ...door });
    expect(readDriverLocation(sent)).toEqual(sent);
  });
});
