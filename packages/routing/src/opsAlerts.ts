/**
 * Ops alert rules. The scan writes these into the admin Reports feed.
 * A missing window is not invented. Automatic scanning stays off.
 */
import { SCHEDULED_SHIFT_END_MIN } from "./constants.ts";
import { bookedPickupWindow, type StoredPickupWindow } from "./windows.ts";

export const OPS_ALERT_KINDS = ["late_stop", "stuck_driver", "failed_payment", "refund_mismatch"] as const;
export type OpsAlertKind = (typeof OPS_ALERT_KINDS)[number];

/** Same quiet period the on-demand board uses before a job moves on. */
export const STUCK_QUIET_MINUTES = 6;
/** Same door wait the on-demand board flags. */
export const STUCK_DOOR_MINUTES = 15;

export interface OpsAlertDraft {
  fingerprint: string;
  kind: OpsAlertKind;
  /** Stored on the Reports row. late shows as Late delivery; the rest show as Something else. */
  issue: "late" | "other";
  details: string;
  orderId: string | null;
  retailOrderId: string | null;
  shopOrderId: string | null;
  stopId: string | null;
  driverId: string | null;
  customerName: string;
}

export interface OpsStopSnapshot {
  id: string;
  kind: string;
  status: string;
  serviceDate: string;
  assignedDriverId: string | null;
  orderId: string | null;
  retailOrderId: string | null;
  shopOrderId: string | null;
  scheduledFor: string | null;
  onDemand: boolean;
  arrivedAt: string | null;
  departedAt: string | null;
  completedAt: string | null;
  customerName: string | null;
}

export interface OpsDriverSnapshot {
  driverId: string;
  name: string | null;
  seenAt: string | null;
  stops: OpsStopSnapshot[];
}

export interface OpsPaymentSnapshot {
  orderId: string;
  paymentStatus: string | null;
  tipStatus: string | null;
  paid: boolean | null;
  amountCents: number | null;
  countedAt: string | null;
  customerName: string | null;
}

export interface OpsLaundryChargeSnapshot {
  paymentId: string;
  orderId: string;
  status: string;
  amountCents: number | null;
  orderAmountCents: number | null;
  orderPaid: boolean | null;
}

export interface OpsJobChargeSnapshot {
  chargeId: string;
  orderId: string | null;
  kind: string;
  status: string;
}

export interface OpsShopOrderSnapshot {
  shopOrderId: string;
  endReason: string | null;
}

export interface OpsRefundSnapshot {
  refundId: string;
  source: "laundry" | "shop";
  orderId: string | null;
  shopOrderId: string | null;
  status: string;
  amountCents: number;
  orderAmountCents: number | null;
  succeededRefundsCents: number | null;
}

export interface OpsMismatchSnapshot {
  errorId: string;
  orderId: string | null;
  kind: string | null;
  acknowledged: boolean;
}

export interface OpsScanInput {
  nowIso: string;
  windows: StoredPickupWindow[];
  stops: OpsStopSnapshot[];
  drivers: OpsDriverSnapshot[];
  payments: OpsPaymentSnapshot[];
  laundryCharges: OpsLaundryChargeSnapshot[];
  jobCharges: OpsJobChargeSnapshot[];
  shopOrders: OpsShopOrderSnapshot[];
  refunds: OpsRefundSnapshot[];
  mismatches: OpsMismatchSnapshot[];
}

const PACIFIC = "America/Los_Angeles";

function pacificParts(iso: string): { date: string; minute: number } | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: PACIFIC,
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

function clockLabel(minute: number): string {
  const hour = Math.floor(minute / 60);
  const min = minute % 60;
  return `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

function minutesBetween(laterIso: string, earlierIso: string): number | null {
  const later = new Date(laterIso).getTime();
  const earlier = new Date(earlierIso).getTime();
  if (Number.isNaN(later) || Number.isNaN(earlier)) return null;
  return (later - earlier) / 60000;
}

function stopWindowEndMin(stop: OpsStopSnapshot, windows: StoredPickupWindow[]): number | null {
  if (stop.kind === "laundry_pickup" && !stop.onDemand) {
    return bookedPickupWindow(stop.scheduledFor, windows)?.endMin ?? null;
  }
  if (stop.kind === "laundry_return" || stop.kind === "retail_store_pickup" || stop.kind === "retail_dropoff") {
    return SCHEDULED_SHIFT_END_MIN;
  }
  return null;
}

function stopIsOpen(status: string): boolean {
  return status !== "completed" && status !== "exception";
}

function draft(partial: OpsAlertDraft): OpsAlertDraft {
  return partial;
}

export function detectLateStops(nowIso: string, stops: OpsStopSnapshot[], windows: StoredPickupWindow[]): OpsAlertDraft[] {
  const now = pacificParts(nowIso);
  if (!now) return [];
  const alerts: OpsAlertDraft[] = [];
  for (const stop of stops) {
    const endMin = stopWindowEndMin(stop, windows);
    if (endMin == null) continue;
    const doneAt = stop.completedAt ?? stop.arrivedAt;
    const done = doneAt ? pacificParts(doneAt) : null;
    const pastWindow = now.date > stop.serviceDate || (now.date === stop.serviceDate && now.minute > endMin);
    const finishedLate = done != null && (done.date > stop.serviceDate || (done.date === stop.serviceDate && done.minute > endMin));
    if (stopIsOpen(stop.status) && pastWindow) {
      alerts.push(draft({
        fingerprint: `late_stop:${stop.id}`,
        kind: "late_stop",
        issue: "late",
        details: `Late stop: ${stop.kind.replaceAll("_", " ")} on ${stop.serviceDate} is still open after ${clockLabel(endMin)}.`,
        orderId: stop.orderId,
        retailOrderId: stop.retailOrderId,
        shopOrderId: stop.shopOrderId,
        stopId: stop.id,
        driverId: stop.assignedDriverId,
        customerName: stop.customerName?.trim() || "Ops",
      }));
    } else if (stop.status === "completed" && finishedLate) {
      alerts.push(draft({
        fingerprint: `late_stop:${stop.id}`,
        kind: "late_stop",
        issue: "late",
        details: `Late stop: ${stop.kind.replaceAll("_", " ")} on ${stop.serviceDate} finished after ${clockLabel(endMin)}.`,
        orderId: stop.orderId,
        retailOrderId: stop.retailOrderId,
        shopOrderId: stop.shopOrderId,
        stopId: stop.id,
        driverId: stop.assignedDriverId,
        customerName: stop.customerName?.trim() || "Ops",
      }));
    }
  }
  return alerts;
}

export function detectStuckDrivers(nowIso: string, drivers: OpsDriverSnapshot[]): OpsAlertDraft[] {
  const alerts: OpsAlertDraft[] = [];
  for (const driver of drivers) {
    const open = driver.stops.filter((stop) => stopIsOpen(stop.status) || (stop.arrivedAt && !stop.departedAt && stop.status !== "exception"));
    if (open.length === 0) continue;
    const door = open.find((stop) => {
      if (!stop.arrivedAt || stop.departedAt) return false;
      const waited = minutesBetween(nowIso, stop.arrivedAt);
      return waited != null && waited >= STUCK_DOOR_MINUTES;
    });
    const quietFor = driver.seenAt ? minutesBetween(nowIso, driver.seenAt) : null;
    const quiet = quietFor == null || quietFor >= STUCK_QUIET_MINUTES;
    if (!door && !quiet) continue;
    const reason = door
      ? `at the door for ${STUCK_DOOR_MINUTES} minutes`
      : quietFor == null
        ? "has sent no location"
        : `phone quiet for ${STUCK_QUIET_MINUTES} minutes`;
    const serviceDate = open[0]?.serviceDate ?? "";
    alerts.push(draft({
      fingerprint: `stuck_driver:${driver.driverId}:${serviceDate}`,
      kind: "stuck_driver",
      issue: "other",
      details: `Stuck driver: ${driver.name?.trim() || "Driver"} ${reason}.`,
      orderId: door?.orderId ?? open[0]?.orderId ?? null,
      retailOrderId: door?.retailOrderId ?? open[0]?.retailOrderId ?? null,
      shopOrderId: door?.shopOrderId ?? open[0]?.shopOrderId ?? null,
      stopId: door?.id ?? open[0]?.id ?? null,
      driverId: driver.driverId,
      customerName: driver.name?.trim() || "Ops",
    }));
  }
  return alerts;
}

export function detectFailedPayments(
  payments: OpsPaymentSnapshot[],
  laundryCharges: OpsLaundryChargeSnapshot[],
  jobCharges: OpsJobChargeSnapshot[],
  shopOrders: OpsShopOrderSnapshot[],
): OpsAlertDraft[] {
  const alerts: OpsAlertDraft[] = [];
  for (const order of payments) {
    if (order.paymentStatus === "failed" || order.paymentStatus === "payment_needed") {
      alerts.push(draft({
        fingerprint: `failed_payment:order:${order.orderId}`,
        kind: "failed_payment",
        issue: "other",
        details: `Failed payment: laundry order is ${order.paymentStatus.replaceAll("_", " ")}.`,
        orderId: order.orderId,
        retailOrderId: null,
        shopOrderId: null,
        stopId: null,
        driverId: null,
        customerName: order.customerName?.trim() || "Ops",
      }));
    }
    if (order.tipStatus === "failed") {
      alerts.push(draft({
        fingerprint: `failed_payment:tip:${order.orderId}`,
        kind: "failed_payment",
        issue: "other",
        details: "Failed payment: the tip charge failed.",
        orderId: order.orderId,
        retailOrderId: null,
        shopOrderId: null,
        stopId: null,
        driverId: null,
        customerName: order.customerName?.trim() || "Ops",
      }));
    }
  }
  for (const charge of laundryCharges) {
    if (charge.status !== "failed") continue;
    alerts.push(draft({
      fingerprint: `failed_payment:charge:${charge.paymentId}`,
      kind: "failed_payment",
      issue: "other",
      details: "Failed payment: the laundry card charge failed.",
      orderId: charge.orderId,
      retailOrderId: null,
      shopOrderId: null,
      stopId: null,
      driverId: null,
      customerName: "Ops",
    }));
  }
  for (const charge of jobCharges) {
    if (charge.status !== "failed") continue;
    alerts.push(draft({
      fingerprint: `failed_payment:job:${charge.chargeId}`,
      kind: "failed_payment",
      issue: "other",
      details: "Failed payment: an on-demand charge failed.",
      orderId: charge.orderId,
      retailOrderId: null,
      shopOrderId: null,
      stopId: null,
      driverId: null,
      customerName: "Ops",
    }));
  }
  for (const shop of shopOrders) {
    if (shop.endReason !== "payment" && shop.endReason !== "unpaid") continue;
    alerts.push(draft({
      fingerprint: `failed_payment:shop:${shop.shopOrderId}`,
      kind: "failed_payment",
      issue: "other",
      details: `Failed payment: store order ended ${shop.endReason}.`,
      orderId: null,
      retailOrderId: null,
      shopOrderId: shop.shopOrderId,
      stopId: null,
      driverId: null,
      customerName: "Ops",
    }));
  }
  return alerts;
}

export function detectRefundMismatches(
  laundryCharges: OpsLaundryChargeSnapshot[],
  refunds: OpsRefundSnapshot[],
  mismatches: OpsMismatchSnapshot[],
  payments: OpsPaymentSnapshot[],
): OpsAlertDraft[] {
  const alerts: OpsAlertDraft[] = [];
  for (const refund of refunds) {
    if (refund.status === "failed") {
      alerts.push(draft({
        fingerprint: `refund_mismatch:${refund.source}:${refund.refundId}`,
        kind: "refund_mismatch",
        issue: "other",
        details: `Refund mismatch: a ${refund.source} refund failed.`,
        orderId: refund.orderId,
        retailOrderId: null,
        shopOrderId: refund.shopOrderId,
        stopId: null,
        driverId: null,
        customerName: "Ops",
      }));
    }
    if (
      refund.status === "succeeded"
      && refund.orderAmountCents != null
      && refund.succeededRefundsCents != null
      && refund.succeededRefundsCents > refund.orderAmountCents
    ) {
      alerts.push(draft({
        fingerprint: `refund_mismatch:over:${refund.source}:${refund.orderId ?? refund.shopOrderId}`,
        kind: "refund_mismatch",
        issue: "other",
        details: "Refund mismatch: succeeded refunds are more than the order amount.",
        orderId: refund.orderId,
        retailOrderId: null,
        shopOrderId: refund.shopOrderId,
        stopId: null,
        driverId: null,
        customerName: "Ops",
      }));
    }
  }
  for (const charge of laundryCharges) {
    if (charge.status !== "succeeded" || charge.orderPaid !== true) continue;
    if (charge.amountCents == null || charge.orderAmountCents == null) continue;
    if (charge.amountCents === charge.orderAmountCents) continue;
    alerts.push(draft({
      fingerprint: `refund_mismatch:charge:${charge.orderId}`,
      kind: "refund_mismatch",
      issue: "other",
      details: "Refund mismatch: the succeeded laundry charge does not match the order amount.",
      orderId: charge.orderId,
      retailOrderId: null,
      shopOrderId: null,
      stopId: null,
      driverId: null,
      customerName: "Ops",
    }));
  }
  for (const order of payments) {
    if (order.paid === true && (order.paymentStatus === "failed" || order.paymentStatus === "payment_needed")) {
      alerts.push(draft({
        fingerprint: `refund_mismatch:paid:${order.orderId}`,
        kind: "refund_mismatch",
        issue: "other",
        details: "Refund mismatch: the order is marked paid while the payment still needs attention.",
        orderId: order.orderId,
        retailOrderId: null,
        shopOrderId: null,
        stopId: null,
        driverId: null,
        customerName: order.customerName?.trim() || "Ops",
      }));
    }
  }
  for (const row of mismatches) {
    if (row.acknowledged) continue;
    const kind = row.kind ?? "";
    if (!/mismatch|refund|amount/i.test(kind) && kind !== "") continue;
    if (kind === "" && !row.orderId) continue;
    alerts.push(draft({
      fingerprint: `refund_mismatch:stripe:${row.errorId}`,
      kind: "refund_mismatch",
      issue: "other",
      details: "Refund mismatch: a Stripe amount mismatch is still open.",
      orderId: row.orderId,
      retailOrderId: null,
      shopOrderId: null,
      stopId: null,
      driverId: null,
      customerName: "Ops",
    }));
  }
  const seen = new Set<string>();
  return alerts.filter((alert) => {
    if (seen.has(alert.fingerprint)) return false;
    seen.add(alert.fingerprint);
    return true;
  });
}

export function detectOpsAlerts(input: OpsScanInput): OpsAlertDraft[] {
  return [
    ...detectLateStops(input.nowIso, input.stops, input.windows),
    ...detectStuckDrivers(input.nowIso, input.drivers),
    ...detectFailedPayments(input.payments, input.laundryCharges, input.jobCharges, input.shopOrders),
    ...detectRefundMismatches(input.laundryCharges, input.refunds, input.mismatches, input.payments),
  ];
}
