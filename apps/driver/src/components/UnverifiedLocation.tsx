import { Badge } from "@rapidual/ui";

export const UNVERIFIED_LOCATION = "No verified location – navigate by address";

/** Shown for a stop with no routable pin, including coord_source legacy_default. */
export function UnverifiedLocation({ stop }: { stop: { lat: number | null; lng: number | null } }) {
  if (stop.lat != null && stop.lng != null) return null;
  return <Badge label={UNVERIFIED_LOCATION} tone="warning" />;
}
