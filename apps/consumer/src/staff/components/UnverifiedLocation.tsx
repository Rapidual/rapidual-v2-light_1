import { Badge } from "@rapidual/ui";
import { isRoutableCoordinate } from "@rapidual/logistics-engine";
import { hasCoords } from "@/staff/components/map/projection";

export const UNVERIFIED_LOCATION = "No verified location – navigate by address";
export const OUTSIDE_SERVICE_AREA = "Outside service area - navigate by address";

/**
 * Null, NaN, 0,0, and legacy_default use the unverified message.
 * A real pin outside the service area uses the other message.
 */
export function locationMessage(stop: {
  lat: number | null;
  lng: number | null;
  coordSource?: string | null;
}): string | null {
  if (hasCoords(stop)) return null;
  if (isRoutableCoordinate(stop.lat, stop.lng, stop.coordSource)) return OUTSIDE_SERVICE_AREA;
  return UNVERIFIED_LOCATION;
}

export function UnverifiedLocation({
  stop,
}: {
  stop: { lat: number | null; lng: number | null; coordSource?: string | null };
}) {
  const message = locationMessage(stop);
  if (!message) return null;
  return <Badge label={message} tone="warning" />;
}
