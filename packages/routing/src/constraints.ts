import type { RoutingStop } from "./types.ts";

/** Retail and marketplace store orders share one precedence key. */
export function storeOrderKey(stop: RoutingStop): string | undefined {
  if (stop.retailOrderId) return `retail:${stop.retailOrderId}`;
  if (stop.shopOrderId) return `shop:${stop.shopOrderId}`;
  return undefined;
}

export function isLocked(status: string | null | undefined): boolean {
  return status === "completed" || status === "done" || status === "enroute" || status === "active" || status === "in_progress";
}

export function precedenceOk(order: RoutingStop[]): boolean {
  const storeSeen = new Map<string, number>();
  const storeNeed = new Map<string, number>();
  const laundryPicked = new Set<string>();
  for (const stop of order) {
    const key = storeOrderKey(stop);
    if (stop.kind === "retail_store_pickup" && key) {
      storeNeed.set(key, (storeNeed.get(key) ?? 0) + 1);
    }
  }
  for (const stop of order) {
    const key = storeOrderKey(stop);
    if (stop.kind === "retail_store_pickup" && key) {
      storeSeen.set(key, (storeSeen.get(key) ?? 0) + 1);
    }
    if (stop.kind === "retail_dropoff" && key) {
      if ((storeSeen.get(key) ?? 0) < (storeNeed.get(key) ?? 0)) return false;
    }
    if (stop.kind === "laundry_pickup" && stop.orderId) laundryPicked.add(stop.orderId);
    if (stop.kind === "laundry_return" && stop.orderId && order.some((s) => s.kind === "laundry_pickup" && s.orderId === stop.orderId)) {
      if (!laundryPicked.has(stop.orderId)) return false;
    }
  }
  return true;
}

export function dropWaiting(stop: RoutingStop, remainingStores: Map<string, number>): boolean {
  const key = storeOrderKey(stop);
  return stop.kind === "retail_dropoff" && !!key && (remainingStores.get(key) ?? 0) > 0;
}

export function storeCounts(stops: RoutingStop[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const stop of stops) {
    const key = storeOrderKey(stop);
    if (stop.kind === "retail_store_pickup" && key) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}
