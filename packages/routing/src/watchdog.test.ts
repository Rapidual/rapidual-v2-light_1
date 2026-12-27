import { describe, expect, it } from "vitest";
import { ZIP_POINTS } from "./fixtures/ocPilot.ts";
import {
  detectGpsDropouts,
  detectStalePaymentHolds,
  detectStuckDispatches,
  detectWatchdogAlerts,
  fixtureWatchdogSnapshot,
  planWatchdogRecoveries,
  recoverGpsDropouts,
  redispatchStuckWork,
  routingDispatchWatchdogAutoRecover,
  routingDispatchWatchdogEnabled,
  scanDispatchWatchdog,
} from "./watchdog.ts";

describe("dispatch watchdog switches", () => {
  it("stays off unless the setting is true", () => {
    expect(routingDispatchWatchdogEnabled(undefined)).toBe(false);
    expect(routingDispatchWatchdogEnabled({ enabled: false })).toBe(false);
    expect(routingDispatchWatchdogEnabled({ enabled: true })).toBe(true);
    expect(routingDispatchWatchdogAutoRecover(undefined)).toBe(false);
    expect(routingDispatchWatchdogAutoRecover({ auto_recover: true })).toBe(true);
  });
});

describe("dispatch watchdog detection", () => {
  it("flags a stuck on-demand search, a GPS dropout, and an orphaned hold", () => {
    const snapshot = fixtureWatchdogSnapshot();
    const alerts = detectWatchdogAlerts(snapshot);
    expect(alerts.map((row) => row.kind).sort()).toEqual([
      "gps_dropout",
      "stale_payment_hold",
      "stuck_dispatch",
      "stuck_dispatch",
    ]);
    const hold = alerts.find((row) => row.kind === "stale_payment_hold");
    expect(hold?.recovery.action).toBe("settle_ended_hold");
    expect(hold?.recovery.opsPath).toBe("settle-job-holds");
    expect(JSON.stringify(hold)).not.toMatch(/pi_|sk_|stripe_payment_intent/i);
  });

  it("does not flag a fresh search or a live GPS ping", () => {
    expect(detectStuckDispatches("2026-12-28T20:02:00.000Z", [{
      jobId: "job-fresh",
      state: "offering",
      mode: "on_demand",
      driverId: null,
      orderId: "ord",
      searchStartedAt: "2026-12-28T20:00:00.000Z",
      createdAt: "2026-12-28T20:00:00.000Z",
      holdConfirmedAt: "2026-12-28T20:00:10.000Z",
      endedAt: null,
    }], [])).toEqual([]);
    expect(detectGpsDropouts("2026-12-28T23:10:00.000Z", [{
      driverId: "drv-live",
      name: "Sam",
      seenAt: "2026-12-28T23:09:00.000Z",
      online: true,
      openStopIds: ["s1"],
    }])).toEqual([]);
  });

  it("names the unplaced-hold ops path and leaves a completed hold as alert only", () => {
    const unplaced = detectStalePaymentHolds("2026-12-28T23:10:00.000Z", [{
      chargeId: "chg-new",
      jobId: "job-ended",
      kind: "hold",
      status: "new",
      intentPlaced: false,
      captureBefore: null,
      createdAt: "2026-12-28T18:00:00.000Z",
      jobState: "expired",
      jobEndedAt: "2026-12-28T18:20:00.000Z",
    }]);
    expect(unplaced[0]?.recovery.action).toBe("release_unplaced_hold");
    expect(unplaced[0]?.recovery.opsPath).toBe("claim_job_holds");
    const completed = detectStalePaymentHolds("2026-12-28T23:10:00.000Z", [{
      chargeId: "chg-done",
      jobId: "job-done",
      kind: "hold",
      status: "held",
      intentPlaced: true,
      captureBefore: "2026-12-30T18:00:00.000Z",
      createdAt: "2026-12-28T18:00:00.000Z",
      jobState: "completed",
      jobEndedAt: "2026-12-28T22:00:00.000Z",
    }]);
    expect(completed[0]?.recovery.action).toBe("alert_only");
  });
});

describe("dispatch watchdog recovery", () => {
  it("does not plan recovery while the switch or auto_recover is off", () => {
    const snapshot = fixtureWatchdogSnapshot();
    const off = scanDispatchWatchdog({ ...snapshot, recover: true });
    expect(off.enabled).toBe(false);
    expect(off.autoRecover).toBe(false);
    expect(off.alerts.length).toBeGreaterThan(0);
    expect(off.recoveries).toEqual([]);
    expect(off.stripe_webhook_mutated).toBe(false);
    expect(off.offers_created).toBe(false);
    const enabledNoAuto = scanDispatchWatchdog({
      ...snapshot,
      enabled: true,
      autoRecover: false,
      recover: true,
    });
    expect(enabledNoAuto.recoveries).toEqual([]);
  });

  it("plans idempotent recoveries without writing assignments or touching the webhook", () => {
    const snapshot = fixtureWatchdogSnapshot();
    const first = scanDispatchWatchdog({
      ...snapshot,
      enabled: true,
      autoRecover: true,
      recover: true,
    });
    expect(first.recoveries.length).toBe(first.alerts.length);
    expect(first.recoveries.every((row) => row.alreadyApplied === false)).toBe(true);
    expect(first.recoveries.every((row) => row.stripeWebhookMutated === false)).toBe(true);
    const second = scanDispatchWatchdog({
      ...snapshot,
      enabled: true,
      autoRecover: true,
      recover: true,
      alreadyApplied: first.recoveries.map((row) => row.fingerprint),
    });
    expect(second.recoveries.every((row) => row.alreadyApplied === true)).toBe(true);
    expect(planWatchdogRecoveries(first.alerts, first.alerts.map((row) => row.fingerprint))
      .every((row) => row.alreadyApplied)).toBe(true);
  });

  it("replans remaining stops and treats a GPS dropout as driver offline", () => {
    const here = ZIP_POINTS["92612"]!;
    const dispatched = redispatchStuckWork({
      serviceDate: "2026-12-28",
      stops: [{
        id: "pu-1",
        kind: "laundry_pickup",
        lat: here.lat,
        lng: here.lng,
        units: 2,
        orderId: "ord-1",
        windowStartMin: 11 * 60,
        windowEndMin: 14 * 60,
      }],
      drivers: [{ driverId: "drv-a", vehicle: { bags: 40, parcels: 16, shiftStartMin: 480, shiftEndMin: 1080 } }],
    });
    expect(dispatched.assignments[0]?.stopIds).toEqual(["pu-1"]);
    const recovered = recoverGpsDropouts({
      serviceDate: "2026-12-28",
      nowMin: 12 * 60,
      stops: [{
        id: "pu-1",
        kind: "laundry_pickup",
        lat: here.lat,
        lng: here.lng,
        units: 2,
        orderId: "ord-1",
        assignedDriverId: "drv-silent",
        status: "pending",
      }, {
        id: "pu-2",
        kind: "laundry_pickup",
        lat: here.lat + 0.01,
        lng: here.lng,
        units: 1,
        orderId: "ord-2",
        assignedDriverId: "drv-live",
        status: "pending",
      }],
      drivers: [
        { driverId: "drv-silent", vehicle: { bags: 40, parcels: 16, shiftStartMin: 480, shiftEndMin: 1080 } },
        { driverId: "drv-live", vehicle: { bags: 40, parcels: 16, shiftStartMin: 480, shiftEndMin: 1080 } },
      ],
      dropoutDriverIds: ["drv-silent"],
    });
    expect(recovered.offers_created).toBe(false);
    expect(recovered.assignments_written).toBe(false);
    expect(recovered.completedStopsUnchanged).toBe(true);
    const moved = recovered.assignments.find((row) => row.driverId === "drv-live");
    expect(moved?.stopIds.includes("pu-1") || recovered.assignments.some((row) => row.stopIds.includes("pu-1"))).toBe(true);
  });
});
