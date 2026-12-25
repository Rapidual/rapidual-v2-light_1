import { useEffect, useMemo } from "react";
import { driverLocationPayload, headingTo, openRouteIdsForDriver } from "@rapidual/utils";
import { isRoutableCoordinate } from "@rapidual/logistics-engine";
import { hasCoords } from "@/staff/components/map/projection";
import { useDriverBroadcast } from "@/staff/lib/broadcast";
import { beat, HEARTBEAT_MS, setActiveRoutes, setNextStop, useDriverPosition } from "@/staff/lib/location";
import { ocToday } from "@/staff/lib/ocDate";
import { useOps } from "@/staff/store/manifest";
import { useOffers } from "@/staff/store/offers";
import { useRoutePlan } from "@/staff/store/routePlan";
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
  const trips = useOffers((s) => s.trips);
  const offers = useOffers((s) => s.allowed);
  const planned = useRoutePlan((s) => s.enabled);
  const allowed = offers || planned;
  // An on-demand customer follows their own driver by their own job. Their trip
  // never puts the driver on the map of everyone else on that route.
  const routeIds = useMemo(
    () => openRouteIdsForDriver(world.stops.filter((stop) => !trips.some((t) => t.stopId === stop.id)), userId, ocToday()),
    [trips, world.stops, userId],
  );
  const next = useMemo(
    () => headingTo(stops.map((stop) => (hasCoords(stop) ? stop : { ...stop, lat: null, lng: null }))),
    [stops],
  );

  useEffect(() => {
    if (userId && status === "unknown") void load(userId, routeIds);
  }, [load, routeIds, status, userId]);
  useEffect(() => { if (online) setActiveRoutes(routeIds); }, [online, routeIds]);
  useEffect(() => { setNextStop(online ? next : null); }, [next, online]);
  const lat = fix?.lat;
  const lng = fix?.lng;
  useEffect(() => {
    if (!online || !allowed || lat === undefined || lng === undefined) return;
    const send = () => void beat({ lat, lng }).then((alive) => { if (alive === false) void load(userId, routeIds); });
    send();
    const timer = setInterval(send, HEARTBEAT_MS + 500);
    return () => clearInterval(timer);
  }, [allowed, lat, lng, load, online, routeIds, userId]);
  useDriverBroadcast(online ? routeIds : [], driverLocationPayload(fix, next));
  return null;
}
