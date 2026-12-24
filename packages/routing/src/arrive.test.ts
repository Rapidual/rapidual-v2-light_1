import { describe, expect, it } from "vitest";
import { decideStopEvent, learnerReady, parseObservedAt } from "./arrive.ts";
import { MIN_ETA_SAMPLES } from "./constants.ts";
import { learnEtaModel } from "./eta.ts";

const stop = {
  stopId: "stop-1",
  assignedDriverId: "drv-1",
  lat: 33.6846,
  lng: -117.851,
  arrivedAt: null as string | null,
  departedAt: null as string | null,
  status: "enroute",
};

const now = new Date("2026-12-28T18:00:00.000Z");

describe("arrival recording", () => {
  it("records a geofence arrival from the device time", () => {
    const decision = decideStopEvent({
      stopId: "stop-1",
      kind: "arrive",
      source: "geofence",
      clientEventId: "evt-1",
      observedAt: "2026-12-28T17:59:00.000Z",
      lat: 33.6846,
      lng: -117.851,
    }, stop, { callerId: "drv-1", isAdmin: false, now });
    expect(decision.write).toBe(true);
    expect(decision.arrivedAt).toBe("2026-12-28T17:59:00.000Z");
  });

  it("rejects a geofence arrival outside the radius and leaves the tap as fallback", () => {
    const far = decideStopEvent({
      stopId: "stop-1",
      kind: "arrive",
      source: "geofence",
      clientEventId: "evt-2",
      observedAt: "2026-12-28T17:59:00.000Z",
      lat: 33.70,
      lng: -117.90,
    }, stop, { callerId: "drv-1", isAdmin: false, now });
    expect(far.ok).toBe(false);
    expect(far.reason).toContain("tap");
    const tap = decideStopEvent({
      stopId: "stop-1",
      kind: "arrive",
      source: "tap",
      clientEventId: "evt-3",
      observedAt: "2026-12-28T17:59:30.000Z",
    }, stop, { callerId: "drv-1", isAdmin: false, now });
    expect(tap.write).toBe(true);
    expect(tap.arrivedAt).toBe("2026-12-28T17:59:30.000Z");
  });

  it("does not overwrite an arrival and does not invent a missing time", () => {
    const again = decideStopEvent({
      stopId: "stop-1",
      kind: "arrive",
      source: "tap",
      clientEventId: "evt-4",
      observedAt: "2026-12-28T18:00:00.000Z",
    }, { ...stop, arrivedAt: "2026-12-28T17:59:00.000Z" }, { callerId: "drv-1", isAdmin: false, now });
    expect(again.idempotent).toBe(true);
    expect(again.write).toBe(false);
    expect(again.arrivedAt).toBe("2026-12-28T17:59:00.000Z");
    expect(parseObservedAt("", now).ok).toBe(false);
    expect(parseObservedAt("2026-12-28T18:10:00.000Z", now).ok).toBe(false);
  });

  it("rejects a driver writing another driver's stop", () => {
    const other = decideStopEvent({
      stopId: "stop-1",
      kind: "arrive",
      source: "tap",
      clientEventId: "evt-other",
      observedAt: "2026-12-28T17:59:00.000Z",
    }, stop, { callerId: "drv-2", isAdmin: false, now });
    expect(other.ok).toBe(false);
    expect(other.write).toBe(false);
    expect(other.arrivedAt).toBeNull();
  });

  it("records departure only after arrival", () => {
    const early = decideStopEvent({
      stopId: "stop-1",
      kind: "depart",
      source: "tap",
      clientEventId: "evt-5",
      observedAt: "2026-12-28T18:00:00.000Z",
    }, stop, { callerId: "drv-1", isAdmin: false, now });
    expect(early.ok).toBe(false);
    const left = decideStopEvent({
      stopId: "stop-1",
      kind: "depart",
      source: "geofence",
      clientEventId: "evt-6",
      observedAt: "2026-12-28T18:00:00.000Z",
      lat: 33.6847,
      lng: -117.8511,
    }, { ...stop, arrivedAt: "2026-12-28T17:59:00.000Z" }, { callerId: "drv-1", isAdmin: false, now });
    expect(left.departedAt).toBe("2026-12-28T18:00:00.000Z");
  });

  it("keeps the default clock until enough hosted samples exist", () => {
    expect(learnerReady(0, MIN_ETA_SAMPLES)).toBe(false);
    expect(learnerReady(MIN_ETA_SAMPLES - 1, MIN_ETA_SAMPLES)).toBe(false);
    expect(learnerReady(MIN_ETA_SAMPLES, MIN_ETA_SAMPLES)).toBe(true);
    expect(learnEtaModel([]).source).toBe("default");
  });
});
