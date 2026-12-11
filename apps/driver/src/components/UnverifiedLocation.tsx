import { Badge } from "@rapidual/ui";
import { hasCoords } from "@/components/map/projection";

export const UNVERIFIED_LOCATION = "No verified location – navigate by address";

/** Shown when the stop has no pin inside the service area, including legacy_default and outside Orange County. */
export function UnverifiedLocation({
  stop,
}: {
  stop: { lat: number | null; lng: number | null; coordSource?: string | null };
}) {
  if (hasCoords(stop)) return null;
  return <Badge label={UNVERIFIED_LOCATION} tone="warning" />;
}
