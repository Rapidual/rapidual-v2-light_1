import { attachPickupDates, type RoutingStop } from "../../../packages/routing/src/index.ts";

export function pickupDatesFromRows(
  rows: { order_id?: string | null; service_date?: string | null }[] | null | undefined,
): Map<string, string> {
  const pickupDateByOrder = new Map<string, string>();
  for (const row of rows ?? []) {
    if (typeof row.order_id === "string" && typeof row.service_date === "string") {
      pickupDateByOrder.set(row.order_id, row.service_date.slice(0, 10));
    }
  }
  return pickupDateByOrder;
}

export function returnOrderIds(stops: RoutingStop[]): string[] {
  return [...new Set(stops.flatMap((stop) => (
    stop.kind === "laundry_return" && stop.orderId && !stop.pickupDate ? [stop.orderId] : []
  )))];
}

export function withHostedPickupDates(
  stops: RoutingStop[],
  rows: { order_id?: string | null; service_date?: string | null }[] | null | undefined,
): RoutingStop[] {
  return attachPickupDates(stops, pickupDatesFromRows(rows));
}
