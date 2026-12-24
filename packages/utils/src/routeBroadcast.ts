/**
 * Route ids a driver may publish live location on.
 * Matches `public.can_publish_route_location`: today's pending or enroute
 * stops assigned to this driver, keyed by the stop's route id.
 */
export interface RouteBroadcastStop {
  assignedDriverId: string | null;
  serviceDate: string;
  status: string;
  routeId?: string | null;
}

export function openRouteIdsForDriver(
  stops: readonly RouteBroadcastStop[],
  driverId: string,
  serviceDate: string,
): string[] {
  const ids = new Set<string>();
  for (const stop of stops) {
    if (stop.assignedDriverId !== driverId) continue;
    if (stop.serviceDate !== serviceDate) continue;
    if (stop.status !== "pending" && stop.status !== "enroute") continue;
    const routeId = stop.routeId?.trim();
    if (routeId) ids.add(routeId);
  }
  return [...ids].sort();
}
