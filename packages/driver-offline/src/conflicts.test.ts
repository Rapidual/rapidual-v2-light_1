import { describe, expect, it } from "vitest";
import { decide } from "./conflicts";

describe("conflict resolution", () => {
  it("never overwrites a completed stop with an earlier status", () => {
    const decision = decide("drv-1", { type: "stop_status", stopId: "s", to: "enroute" }, {
      stop: { id: "s", status: "completed", assignedDriverId: "drv-1" },
    });
    expect(decision.kind).toBe("already_done");
  });

  it("flags a canceled order instead of completing it", () => {
    const decision = decide("drv-1", { type: "stop_status", stopId: "s", to: "completed" }, {
      stop: { id: "s", status: "enroute", assignedDriverId: "drv-1", orderCanceled: true },
    });
    expect(decision).toMatchObject({ kind: "conflict", result: { kind: "canceled" } });
  });

  it("flags a reassigned stop", () => {
    const decision = decide("drv-1", { type: "bag_scan", stopId: "s", tag: "A" }, {
      stop: { id: "s", status: "enroute", assignedDriverId: "drv-2" },
    });
    expect(decision).toMatchObject({ kind: "conflict", result: { kind: "reassigned" } });
  });

  it("does not move a bag backward at WashHQ", () => {
    const decision = decide("drv-1", { type: "washhq_intake", tag: "A" }, {
      bag: { tag: "A", custody: "washing", orderId: "o" },
    });
    expect(decision.kind).toBe("already_done");
  });

  it("applies intake when the bag is still picked up", () => {
    const decision = decide("drv-1", { type: "washhq_intake", tag: "A" }, {
      bag: { tag: "A", custody: "picked_up", orderId: "o" },
    });
    expect(decision.kind).toBe("apply");
  });
});
