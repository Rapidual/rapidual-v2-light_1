import { useSegments } from "expo-router";
import { DriverPresence } from "@/staff/components/DriverPresence";
import { OutboxHost } from "@/staff/components/OutboxHost";
import { OfferHost } from "@/staff/components/OfferHost";
import { RouteOfferHost } from "@/staff/route/RouteOffer";
import { RoutePlanHost } from "@/staff/route/RoutePlanHost";
// Registers the background location task when the app starts, which the phone
// needs when it wakes the app during a shift. This asks for no permission.
import "@/staff/lib/location";
import { useShift } from "@/staff/store/shift";
import { modeOf } from "@/lib/modes";
import { useRoles } from "@/store/roles";

/**
 * Keeps sharing the driver's position, and showing trip offers, from any screen
 * while they are online, including when they switch to ordering. A customer never mounts it, so they
 * are never asked for the driver's permissions.
 */
export function DriverPresenceHost() {
  const segments = useSegments();
  const isDriver = useRoles((s) => s.roles.driver);
  const online = useShift((s) => s.status === "online");
  if (!isDriver) return null;
  if (!online && modeOf(segments) !== "driver") return <OutboxHost />;
  return (
    <>
      <OutboxHost />
      <DriverPresence />
      <OfferHost />
      <RoutePlanHost />
      <RouteOfferHost />
    </>
  );
}
