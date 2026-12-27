/**
 * Idempotent ops watchdog for stuck dispatches, silent GPS dropouts, and
 * orphaned or stale payment holds. Detection is read-only. Recovery plans
 * do not write stop assignments, create offers, or call Stripe webhook
 * handlers. Hold recovery names the existing settle-job-holds ops path.
 */
import {
  GPS_DROPOUT_MINUTES,
  ROUTING_DISPATCH_WATCHDOG_AUTO_RECOVER_DEFAULT,
  ROUTING_DISPATCH_WATCHDOG_DEFAULT_ENABLED,
  STUCK_DISPATCH_SEARCH_MINUTES,
} from "./constants.ts";
import { dispatchDay, type DispatchDriver } from "./dispatch.ts";
import { PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { recoverDisruptions, type RecoveryDriver, type RecoveryStop } from "./recovery.ts";
import type { RoutingStop, Vehicle } from "./types.ts";

export const WATCHDOG_ALERT_KINDS = ["stuck_dispatch", "gps_dropout", "stale_payment_hold"] as const;
export type WatchdogAlertKind = (typeof WATCHDOG_ALERT_KINDS)[number];

export const WATCHDOG_RECOVERY_ACTIONS = [
  "redispatch_remaining",
  "recover_offline_driver",
  "settle_ended_hold",
  "release_unplaced_hold",
  "alert_only",
] as const;
export type WatchdogRecoveryAction = (typeof WATCHDOG_RECOVERY_ACTIONS)[number];

export interface WatchdogAlert {
  fingerprint: string;
  kind: WatchdogAlertKind;
  severity: "warning" | "critical";
  details: string;
  jobId: string | null;
  chargeId: string | null;
  stopId: string | null;
  driverId: string | null;
  orderId: string | null;
  recovery: {
    action: WatchdogRecoveryAction;
    safe: true;
    idempotent: true;
    opsPath: string;
  };
}

export interface WatchdogJobSnapshot {
  jobId: string;
  state: string;
  mode: string;
  driverId: string | null;
  orderId: string | null;
  searchStartedAt: string | null;
  createdAt: string;
  holdConfirmedAt: string | null;
  endedAt: string | null;
}

export interface WatchdogStopSnapshot {
  id: string;
  kind: string;
  status: string;
  serviceDate: string;
  assignedDriverId: string | null;
  orderId: string | null;
  retailOrderId: string | null;
  shopOrderId: string | null;
  arrivedAt: string | null;
  completedAt: string | null;
  windowEndMin?: number | null;
}

export interface WatchdogDriverSnapshot {
  driverId: string;
  name: string | null;
  seenAt: string | null;
  online: boolean;
  openStopIds: string[];
}

export interface WatchdogHoldSnapshot {
  chargeId: string;
  jobId: string;
  kind: string;
  status: string;
  /** True when a PaymentIntent exists. The id itself is never copied into an alert. */
  intentPlaced: boolean;
  captureBefore: string | null;
  createdAt: string;
  jobState: string;
  jobEndedAt: string | null;
}

export interface WatchdogScanInput {
  nowIso: string;
  serviceDate?: string;
  jobs: WatchdogJobSnapshot[];
  stops: WatchdogStopSnapshot[];
  drivers: WatchdogDriverSnapshot[];
  holds: WatchdogHoldSnapshot[];
}

export interface WatchdogRecoveryPlan {
  fingerprint: string;
  action: WatchdogRecoveryAction;
  alreadyApplied: boolean;
  safe: true;
  idempotent: true;
  opsPath: string;
  assignmentsWritten: false;
  offersCreated: false;
  stripeWebhookMutated: false;
}

export interface WatchdogScanResult {
  enabled: boolean;
  autoRecover: boolean;
  autoScan: false;
  persisted: false;
  offers_created: false;
  assignments_written: false;
  stripe_webhook_mutated: false;
  alerts: WatchdogAlert[];
  recoveries: WatchdogRecoveryPlan[];
}

const ACTIVE_JOB_STATES = new Set(["requested", "offering", "no_driver"]);
const ENDED_JOB_STATES = new Set(["canceled", "expired"]);
const OPEN_HOLD_STATUSES = new Set(["new", "held"]);

/** True only when app_settings.routing_dispatch_watchdog.enabled is true. Missing means off. */
export function routingDispatchWatchdogEnabled(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return (value as { enabled?: unknown }).enabled === true;
}

/** True only when auto_recover is true. Missing means off. */
export function routingDispatchWatchdogAutoRecover(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return (value as { auto_recover?: unknown }).auto_recover === true;
}

function minutesBetween(laterIso: string, earlierIso: string): number | null {
  const later = new Date(laterIso).getTime();
  const earlier = new Date(earlierIso).getTime();
  if (Number.isNaN(later) || Number.isNaN(earlier)) return null;
  return (later - earlier) / 60000;
}

function stopIsOpen(status: string): boolean {
  return status !== "completed" && status !== "exception" && status !== "done";
}

function pacificMinute(iso: string): { date: string; minute: number } | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)) {
    parts[part.type] = part.value;
  }
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  if (!parts.year || !parts.month || !parts.day || !Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: hour * 60 + minute };
}

function alert(partial: WatchdogAlert): WatchdogAlert {
  return partial;
}

export function detectStuckDispatches(nowIso: string, jobs: WatchdogJobSnapshot[], stops: WatchdogStopSnapshot[]): WatchdogAlert[] {
  const alerts: WatchdogAlert[] = [];
  for (const job of jobs) {
    if (job.mode !== "on_demand") continue;
    if (!ACTIVE_JOB_STATES.has(job.state)) continue;
    const started = job.searchStartedAt ?? job.createdAt;
    const waited = minutesBetween(nowIso, started);
    if (waited == null || waited < STUCK_DISPATCH_SEARCH_MINUTES) continue;
    if (job.driverId) continue;
    alerts.push(alert({
      fingerprint: `stuck_dispatch:job:${job.jobId}`,
      kind: "stuck_dispatch",
      severity: job.state === "no_driver" ? "critical" : "warning",
      details: `Stuck dispatch: on-demand job is ${job.state.replaceAll("_", " ")} after ${STUCK_DISPATCH_SEARCH_MINUTES} minutes with no driver.`,
      jobId: job.jobId,
      chargeId: null,
      stopId: null,
      driverId: null,
      orderId: job.orderId,
      recovery: {
        action: "redispatch_remaining",
        safe: true,
        idempotent: true,
        opsPath: "dispatch-driver-day",
      },
    }));
  }
  const now = pacificMinute(nowIso);
  for (const stop of stops) {
    if (!stopIsOpen(stop.status) || !stop.assignedDriverId) continue;
    if (stop.arrivedAt || stop.completedAt) continue;
    if (stop.windowEndMin == null || !now) continue;
    const pastWindow = now.date > stop.serviceDate || (now.date === stop.serviceDate && now.minute > stop.windowEndMin);
    if (!pastWindow) continue;
    alerts.push(alert({
      fingerprint: `stuck_dispatch:stop:${stop.id}`,
      kind: "stuck_dispatch",
      severity: "warning",
      details: `Stuck dispatch: assigned ${stop.kind.replaceAll("_", " ")} is still pending with no arrival.`,
      jobId: null,
      chargeId: null,
      stopId: stop.id,
      driverId: stop.assignedDriverId,
      orderId: stop.orderId,
      recovery: {
        action: "redispatch_remaining",
        safe: true,
        idempotent: true,
        opsPath: "dispatch-driver-day",
      },
    }));
  }
  return alerts;
}

export function detectGpsDropouts(nowIso: string, drivers: WatchdogDriverSnapshot[]): WatchdogAlert[] {
  const alerts: WatchdogAlert[] = [];
  for (const driver of drivers) {
    if (!driver.online && driver.openStopIds.length === 0) continue;
    if (driver.openStopIds.length === 0) continue;
    const silentFor = driver.seenAt ? minutesBetween(nowIso, driver.seenAt) : null;
    const silent = silentFor == null || silentFor >= GPS_DROPOUT_MINUTES;
    if (!silent) continue;
    const reason = silentFor == null
      ? "has sent no GPS"
      : `GPS silent for ${GPS_DROPOUT_MINUTES} minutes`;
    alerts.push(alert({
      fingerprint: `gps_dropout:${driver.driverId}`,
      kind: "gps_dropout",
      severity: "critical",
      details: `GPS dropout: ${driver.name?.trim() || "Driver"} ${reason} with open stops.`,
      jobId: null,
      chargeId: null,
      stopId: driver.openStopIds[0] ?? null,
      driverId: driver.driverId,
      orderId: null,
      recovery: {
        action: "recover_offline_driver",
        safe: true,
        idempotent: true,
        opsPath: "recover-route-disruptions",
      },
    }));
  }
  return alerts;
}

export function detectStalePaymentHolds(nowIso: string, holds: WatchdogHoldSnapshot[]): WatchdogAlert[] {
  const alerts: WatchdogAlert[] = [];
  for (const hold of holds) {
    if (hold.kind !== "hold" || !OPEN_HOLD_STATUSES.has(hold.status)) continue;
    const ended = ENDED_JOB_STATES.has(hold.jobState);
    const expired = hold.captureBefore != null && minutesBetween(nowIso, hold.captureBefore) != null
      && (minutesBetween(nowIso, hold.captureBefore) ?? 0) >= 0;
    const unplacedAge = minutesBetween(nowIso, hold.createdAt);
    const unplaced = !hold.intentPlaced && ended && unplacedAge != null && unplacedAge >= 10;
    const completedOrphan = hold.jobState === "completed" || hold.jobState === "delivered";
    if (!ended && !expired && !unplaced && !completedOrphan) continue;

    let action: WatchdogRecoveryAction = "alert_only";
    let opsPath = "scan-ops-alerts";
    let details = "Stale payment hold: a card hold is still open.";
    if (unplaced) {
      action = "release_unplaced_hold";
      opsPath = "claim_job_holds";
      details = "Orphaned payment hold: the hold never reached Stripe and the job ended.";
    } else if (ended) {
      action = "settle_ended_hold";
      opsPath = "settle-job-holds";
      details = "Orphaned payment hold: the job ended and the card hold is still open.";
    } else if (expired) {
      details = "Stale payment hold: capture_before has passed and the hold is still open.";
    } else if (completedOrphan) {
      details = "Orphaned payment hold: the job finished and the hold was not captured or released.";
    }

    alerts.push(alert({
      fingerprint: `stale_payment_hold:${hold.chargeId}`,
      kind: "stale_payment_hold",
      severity: ended || unplaced ? "critical" : "warning",
      details,
      jobId: hold.jobId,
      chargeId: hold.chargeId,
      stopId: null,
      driverId: null,
      orderId: null,
      recovery: {
        action,
        safe: true,
        idempotent: true,
        opsPath,
      },
    }));
  }
  return alerts;
}

export function detectWatchdogAlerts(input: WatchdogScanInput): WatchdogAlert[] {
  const seen = new Set<string>();
  const alerts = [
    ...detectStuckDispatches(input.nowIso, input.jobs, input.stops),
    ...detectGpsDropouts(input.nowIso, input.drivers),
    ...detectStalePaymentHolds(input.nowIso, input.holds),
  ];
  return alerts.filter((row) => {
    if (seen.has(row.fingerprint)) return false;
    seen.add(row.fingerprint);
    return true;
  });
}

export function planWatchdogRecoveries(
  alerts: WatchdogAlert[],
  alreadyApplied: Iterable<string> = [],
): WatchdogRecoveryPlan[] {
  const applied = new Set(alreadyApplied);
  return alerts.map((row) => ({
    fingerprint: row.fingerprint,
    action: row.recovery.action,
    alreadyApplied: applied.has(row.fingerprint),
    safe: true as const,
    idempotent: true as const,
    opsPath: row.recovery.opsPath,
    assignmentsWritten: false as const,
    offersCreated: false as const,
    stripeWebhookMutated: false as const,
  }));
}

export function scanDispatchWatchdog(input: WatchdogScanInput & {
  enabled?: boolean;
  autoRecover?: boolean;
  recover?: boolean;
  alreadyApplied?: string[];
}): WatchdogScanResult {
  const enabled = input.enabled === true;
  const autoRecover = input.autoRecover === true;
  const alerts = detectWatchdogAlerts(input);
  const recover = input.recover === true && enabled && autoRecover;
  return {
    enabled,
    autoRecover,
    autoScan: false,
    persisted: false,
    offers_created: false,
    assignments_written: false,
    stripe_webhook_mutated: false,
    alerts,
    recoveries: recover ? planWatchdogRecoveries(alerts, input.alreadyApplied ?? []) : [],
  };
}

export interface WatchdogRedispatchInput {
  serviceDate: string;
  stops: RoutingStop[];
  drivers: DispatchDriver[];
  depot?: { lat: number; lng: number };
}

/** Replan remaining work. Does not write assignments or create offers. */
export function redispatchStuckWork(input: WatchdogRedispatchInput) {
  return dispatchDay({
    serviceDate: input.serviceDate,
    depot: input.depot ?? PILOT_DEPOT,
    stops: input.stops,
    drivers: input.drivers,
  });
}

export interface WatchdogGpsRecoveryInput {
  serviceDate: string;
  nowMin: number;
  stops: RecoveryStop[];
  drivers: RecoveryDriver[];
  dropoutDriverIds: string[];
  depot?: { lat: number; lng: number };
}

/** Treat silent GPS as driver_offline. Completed stops stay put. Writes nothing. */
export function recoverGpsDropouts(input: WatchdogGpsRecoveryInput) {
  const dropouts = new Set(input.dropoutDriverIds);
  return recoverDisruptions({
    enabled: true,
    serviceDate: input.serviceDate,
    depot: input.depot ?? PILOT_DEPOT,
    nowMin: input.nowMin,
    stops: input.stops,
    drivers: input.drivers.map((driver) => ({
      ...driver,
      online: dropouts.has(driver.driverId) ? false : driver.online !== false,
      vehicle: driver.vehicle ?? PILOT_VEHICLE,
    })),
    disruptions: [...dropouts].map((driverId) => ({ kind: "driver_offline" as const, driverId })),
  });
}

export function fixtureWatchdogSnapshot(nowIso = "2026-12-28T23:10:00.000Z"): WatchdogScanInput {
  return {
    nowIso,
    serviceDate: "2026-12-28",
    jobs: [
      {
        jobId: "job-stuck",
        state: "offering",
        mode: "on_demand",
        driverId: null,
        orderId: "ord-stuck",
        searchStartedAt: "2026-12-28T20:00:00.000Z",
        createdAt: "2026-12-28T20:00:00.000Z",
        holdConfirmedAt: "2026-12-28T20:00:10.000Z",
        endedAt: null,
      },
      {
        jobId: "job-ended",
        state: "canceled",
        mode: "on_demand",
        driverId: null,
        orderId: "ord-ended",
        searchStartedAt: "2026-12-28T18:00:00.000Z",
        createdAt: "2026-12-28T18:00:00.000Z",
        holdConfirmedAt: "2026-12-28T18:00:10.000Z",
        endedAt: "2026-12-28T18:20:00.000Z",
      },
    ],
    stops: [
      {
        id: "stop-stuck",
        kind: "laundry_pickup",
        status: "pending",
        serviceDate: "2026-12-28",
        assignedDriverId: "drv-silent",
        orderId: "ord-silent",
        retailOrderId: null,
        shopOrderId: null,
        arrivedAt: null,
        completedAt: null,
        windowEndMin: 14 * 60,
      },
    ],
    drivers: [
      {
        driverId: "drv-silent",
        name: "Alex",
        seenAt: "2026-12-28T23:05:00.000Z",
        online: true,
        openStopIds: ["stop-stuck"],
      },
    ],
    holds: [
      {
        chargeId: "chg-orphan",
        jobId: "job-ended",
        kind: "hold",
        status: "held",
        intentPlaced: true,
        captureBefore: "2026-12-29T18:00:00.000Z",
        createdAt: "2026-12-28T18:00:00.000Z",
        jobState: "canceled",
        jobEndedAt: "2026-12-28T18:20:00.000Z",
      },
    ],
  };
}

export {
  GPS_DROPOUT_MINUTES,
  ROUTING_DISPATCH_WATCHDOG_AUTO_RECOVER_DEFAULT,
  ROUTING_DISPATCH_WATCHDOG_DEFAULT_ENABLED,
  STUCK_DISPATCH_SEARCH_MINUTES,
};
