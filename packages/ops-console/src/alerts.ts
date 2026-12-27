import { isPilotZip, serviceAreaCity } from "../../shared/src/serviceArea.ts";
import { hoursBetween, pacificParts } from "./clock.ts";
import type { LiveOrderRow, RawJob, RawOrder, RawRetailOrder, RawShopOrder, SlaRisk } from "./types.ts";

const ACTIVE_LAUNDRY = new Set([
  "scheduled",
  "driver_enroute_pickup",
  "picked_up",
  "at_washhq",
  "washing",
  "folding",
  "quality_check",
  "driver_enroute_delivery",
]);

const ACTIVE_RETAIL = new Set(["pending_payment", "paid", "out_for_delivery"]);
const ACTIVE_SHOP = new Set(["placing", "placed", "confirmed"]);
const ACTIVE_JOB = new Set([
  "requested",
  "offering",
  "accepted",
  "en_route",
  "arrived",
  "picked_up",
  "at_washhq",
  "counted",
  "ready",
  "out_for_delivery",
]);

export function isActiveLaundry(order: RawOrder): boolean {
  const stage = order.stage ?? "";
  return ACTIVE_LAUNDRY.has(stage);
}

export function isActiveRetail(order: RawRetailOrder): boolean {
  return ACTIVE_RETAIL.has(order.status ?? "");
}

export function isActiveShop(order: RawShopOrder): boolean {
  return ACTIVE_SHOP.has(order.state ?? "");
}

export function isActiveJob(job: RawJob): boolean {
  return job.mode === "on_demand" && ACTIVE_JOB.has(job.state ?? "");
}

function worse(a: SlaRisk, b: SlaRisk): SlaRisk {
  const rank = { none: 0, watch: 1, breach: 2 };
  return rank[a] >= rank[b] ? a : b;
}

export function laundrySla(order: RawOrder, now: Date): { risk: SlaRisk; reason: string | null } {
  let risk: SlaRisk = "none";
  let reason: string | null = null;
  if (order.payment_status === "payment_needed" || order.payment_status === "failed") {
    risk = "breach";
    reason = "Payment needs attention";
  }
  if (order.scheduled_for && (order.stage === "scheduled" || order.stage === "driver_enroute_pickup")) {
    const hours = hoursBetween(order.scheduled_for, now);
    if (hours != null && hours > 1) {
      risk = worse(risk, "breach");
      reason = "Pickup window has passed";
    } else if (hours != null && hours > 0) {
      risk = worse(risk, "watch");
      reason = reason ?? "Pickup window is ending";
    }
  }
  if (order.zip && !isPilotZip(order.zip)) {
    risk = worse(risk, "watch");
    reason = reason ?? "ZIP is outside the 21 pilot ZIPs";
  }
  return { risk, reason };
}

export function jobSla(job: RawJob, now: Date): { risk: SlaRisk; reason: string | null } {
  if ((job.state === "requested" || job.state === "offering") && job.search_started_at) {
    const hours = hoursBetween(job.search_started_at, now);
    if (hours != null && hours * 60 >= 8) return { risk: "breach", reason: "Driver search is running long" };
    if (hours != null && hours * 60 >= 4) return { risk: "watch", reason: "Still looking for a driver" };
  }
  if (job.state === "no_driver") return { risk: "breach", reason: "No driver accepted" };
  return { risk: "none", reason: null };
}

export function retailSla(order: RawRetailOrder, now: Date): { risk: SlaRisk; reason: string | null } {
  if (order.status === "pending_payment" && order.created_at) {
    const hours = hoursBetween(order.created_at, now);
    if (hours != null && hours >= 1) return { risk: "watch", reason: "Checkout still unpaid" };
  }
  if (order.payment_status === "unpaid" && order.status === "paid") {
    return { risk: "breach", reason: "Marked paid without a paid payment status" };
  }
  void now;
  return { risk: "none", reason: null };
}

export function shopSla(order: RawShopOrder, now: Date): { risk: SlaRisk; reason: string | null } {
  if (order.state === "placed" && order.created_at) {
    const hours = hoursBetween(order.created_at, now);
    if (hours != null && hours >= 0.5) return { risk: "watch", reason: "Stores still confirming" };
  }
  if (order.zip && !isPilotZip(order.zip)) return { risk: "watch", reason: "ZIP is outside the 21 pilot ZIPs" };
  void pacificParts(now);
  return { risk: "none", reason: null };
}

export function cityForZip(zip: string | null | undefined): string | null {
  if (!zip) return null;
  return serviceAreaCity(zip) ?? null;
}

export function countSla(orders: LiveOrderRow[]): { slaWatch: number; slaBreach: number } {
  return {
    slaWatch: orders.filter((row) => row.slaRisk === "watch").length,
    slaBreach: orders.filter((row) => row.slaRisk === "breach").length,
  };
}
