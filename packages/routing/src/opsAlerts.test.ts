import { describe, expect, it } from "vitest";
import {
  detectFailedPayments,
  detectLateStops,
  detectOpsAlerts,
  detectRefundMismatches,
  detectStuckDrivers,
  type OpsStopSnapshot,
} from "./opsAlerts.ts";

const windows = [
  { startMin: 8 * 60, endMin: 11 * 60 },
  { startMin: 11 * 60, endMin: 14 * 60 },
  { startMin: 14 * 60, endMin: 18 * 60 },
];

function stop(partial: Partial<OpsStopSnapshot> & Pick<OpsStopSnapshot, "id" | "kind">): OpsStopSnapshot {
  return {
    status: "pending",
    serviceDate: "2026-12-28",
    assignedDriverId: "drv-1",
    orderId: "ord-1",
    retailOrderId: null,
    shopOrderId: null,
    scheduledFor: "2026-12-28T16:30:00.000Z",
    onDemand: false,
    arrivedAt: null,
    departedAt: null,
    completedAt: null,
    customerName: "Casey",
    ...partial,
  };
}

describe("ops alerts", () => {
  it("flags a scheduled pickup still open after its stored window", () => {
    const alerts = detectLateStops("2026-12-28T19:05:00.000Z", [stop({ id: "s1", kind: "laundry_pickup" })], windows);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.kind).toBe("late_stop");
    expect(alerts[0]?.issue).toBe("late");
    expect(alerts[0]?.details).toContain("11:00");
  });

  it("does not invent a window for an on-demand pickup", () => {
    const alerts = detectLateStops(
      "2026-12-28T22:00:00.000Z",
      [stop({ id: "s2", kind: "laundry_pickup", onDemand: true, scheduledFor: "2026-12-28T16:30:00.000Z" })],
      windows,
    );
    expect(alerts).toEqual([]);
  });

  it("flags a return still open after the scheduled shift", () => {
    const alerts = detectLateStops(
      "2026-12-29T02:05:00.000Z",
      [stop({ id: "s3", kind: "laundry_return", scheduledFor: null })],
      windows,
    );
    expect(alerts[0]?.fingerprint).toBe("late_stop:s3");
  });

  it("flags a driver whose phone went quiet with an open stop", () => {
    const alerts = detectStuckDrivers("2026-12-28T18:10:00.000Z", [{
      driverId: "drv-1",
      name: "Ada",
      seenAt: "2026-12-28T18:03:00.000Z",
      stops: [stop({ id: "s1", kind: "laundry_pickup", status: "enroute" })],
    }]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.kind).toBe("stuck_driver");
    expect(alerts[0]?.details).toContain("quiet");
  });

  it("flags a driver still at the door after 15 minutes", () => {
    const alerts = detectStuckDrivers("2026-12-28T18:20:00.000Z", [{
      driverId: "drv-1",
      name: "Ada",
      seenAt: "2026-12-28T18:19:00.000Z",
      stops: [stop({
        id: "s1",
        kind: "laundry_pickup",
        status: "enroute",
        arrivedAt: "2026-12-28T18:04:00.000Z",
      })],
    }]);
    expect(alerts[0]?.details).toContain("door");
  });

  it("flags failed laundry, tip, job, and store payments", () => {
    const alerts = detectFailedPayments(
      [{ orderId: "o1", paymentStatus: "payment_needed", tipStatus: "failed", paid: false, amountCents: 1400, countedAt: "2026-12-28T20:00:00Z", customerName: "Casey" }],
      [{ paymentId: "p1", orderId: "o1", status: "failed", amountCents: 1400, orderAmountCents: 1400, orderPaid: false }],
      [{ chargeId: "j1", orderId: "o2", kind: "difference", status: "failed" }],
      [{ shopOrderId: "shop-1", endReason: "payment" }],
    );
    expect(alerts.map((row) => row.fingerprint).sort()).toEqual([
      "failed_payment:charge:p1",
      "failed_payment:job:j1",
      "failed_payment:order:o1",
      "failed_payment:shop:shop-1",
      "failed_payment:tip:o1",
    ]);
  });

  it("flags a failed refund and a charge that does not match the order", () => {
    const alerts = detectRefundMismatches(
      [{ paymentId: "p1", orderId: "o1", status: "succeeded", amountCents: 1200, orderAmountCents: 1400, orderPaid: true }],
      [{
        refundId: "r1",
        source: "laundry",
        orderId: "o1",
        shopOrderId: null,
        status: "failed",
        amountCents: 200,
        orderAmountCents: 1400,
        succeededRefundsCents: 0,
      }],
      [{ errorId: "9", orderId: "o1", kind: "amount_mismatch", acknowledged: false }],
      [],
    );
    expect(alerts.some((row) => row.kind === "refund_mismatch" && row.details.includes("failed"))).toBe(true);
    expect(alerts.some((row) => row.fingerprint === "refund_mismatch:charge:o1")).toBe(true);
    expect(alerts.some((row) => row.fingerprint === "refund_mismatch:stripe:9")).toBe(true);
  });

  it("returns every kind from one scan and writes nothing by itself", () => {
    const alerts = detectOpsAlerts({
      nowIso: "2026-12-28T19:20:00.000Z",
      windows,
      stops: [stop({ id: "s1", kind: "laundry_pickup" })],
      drivers: [{
        driverId: "drv-1",
        name: "Ada",
        seenAt: "2026-12-28T19:00:00.000Z",
        stops: [stop({ id: "s1", kind: "laundry_pickup", status: "enroute" })],
      }],
      payments: [{ orderId: "o1", paymentStatus: "failed", tipStatus: "none", paid: false, amountCents: 1400, countedAt: "2026-12-28T18:00:00Z", customerName: "Casey" }],
      laundryCharges: [],
      jobCharges: [],
      shopOrders: [],
      refunds: [{
        refundId: "r1",
        source: "laundry",
        orderId: "o1",
        shopOrderId: null,
        status: "failed",
        amountCents: 200,
        orderAmountCents: 1400,
        succeededRefundsCents: 0,
      }],
      mismatches: [],
    });
    expect(new Set(alerts.map((row) => row.kind))).toEqual(new Set(["late_stop", "stuck_driver", "failed_payment", "refund_mismatch"]));
  });
});
