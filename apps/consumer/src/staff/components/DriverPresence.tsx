import { useEffect, useMemo } from "react";
import { driverLocationPayload, headingTo, openRouteIdsForDriver } from "@rapidual/utils";
import { isRoutableCoordinate } from "@rapidual/logistics-engine";
import { hasCoords } from "@/staff/components/map/projection";
import { useDriverBroadcast } from "@/staff/lib/broadcast";
import { setActiveRoutes, setNextStop, useDriverPosition } from "@/staff/lib/location";
import { ocToday } from "@/staff/lib/ocDate";
import { useOps } from "@/staff/store/manifest";
import { useShift } from "@/staff/store/shift";

/**
 * Shares the driver's position from any screen while they are online. It sends
 * a real GPS fix or nothing, and minutes only to the stop they have started.
 */
export function DriverPresence() {
  const stops = useOps((s) => s.manifest.stops);
  const world = useOps((s) => s.world);
  const userId = useOps((s) => s.userId);
  const status = useShift((s) => s.status);
  const load = useShift((s) => s.load);
  const online = status === "online";
  const position = useDriverPosition();
  const fix = position && isRoutableCoordinate(position.lat, position.lng) ? position : null;
  const routeIds = useMemo(() => openRouteIdsForDriver(world.stops, userId, ocToday()), [world.stops, userId]);
  const next = useMemo(
    () => headingTo(stops.map((stop) => (hasCoords(stop) ? stop : { ...stop, lat: null, lng: null }))),
    [stops],
  );

  useEffect(() => {
    if (userId && status === "unknown") void load(userId, routeIds);
  }, [load, routeIds, status, userId]);
  useEffect(() => { if (online) setActiveRoutes(routeIds); }, [online, routeIds]);
  useEffect(() => { setNextStop(online ? next : null); }, [next, online]);
  useDriverBroadcast(online ? routeIds : [], driverLocationPayload(fix, next));
  return null;
}
