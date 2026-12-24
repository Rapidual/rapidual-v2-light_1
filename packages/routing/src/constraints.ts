import type { RoutingStop } from "./types.ts";

export function isLocked(status: string | null | undefined): boolean {
  return status === "completed" || status === "done" || status === "enroute" || status === "active" || status === "in_progress";
}

export function precedenceOk(order: RoutingStop[]): boolean {
  const storeSeen = new Map<string, number>();
  const storeNeed = new Map<string, number>();
  const laundryPicked = new Set<string>();
  for (const stop of order) {
    if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
      storeNeed.set(stop.retailOrderId, (storeNeed.get(stop.retailOrderId) ?? 0) + 1);
    }
  }
  for (const stop of order) {
    if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
      storeSeen.set(stop.retailOrderId, (storeSeen.get(stop.retailOrderId) ?? 0) + 1);
    }
    if (stop.kind === "retail_dropoff" && stop.retailOrderId) {
      if ((storeSeen.get(stop.retailOrderId) ?? 0) < (storeNeed.get(stop.retailOrderId) ?? 0)) return false;
    }
    if (stop.kind === "laundry_pickup" && stop.orderId) laundryPicked.add(stop.orderId);
    if (stop.kind === "laundry_return" && stop.orderId && order.some((s) => s.kind === "laundry_pickup" && s.orderId === stop.orderId)) {
      if (!laundryPicked.has(stop.orderId)) return false;
    }
  }
  return true;
}

export function dropWaiting(stop: RoutingStop, remainingStores: Map<string, number>): boolean {
  return stop.kind === "retail_dropoff" && !!stop.retailOrderId && (remainingStores.get(stop.retailOrderId) ?? 0) > 0;
}

export function storeCounts(stops: RoutingStop[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const stop of stops) {
    if (stop.kind === "retail_store_pickup" && stop.retailOrderId) {
      counts.set(stop.retailOrderId, (counts.get(stop.retailOrderId) ?? 0) + 1);
    }
  }
  return counts;
}
