import { Platform } from "react-native";
import { hasCoords } from "@/staff/components/map/projection";

/** A stop can be opened in maps from coordinates, or from the street address. */
export function navigationUrl(
  stop: { lat: number | null; lng: number | null; address: string; coordSource?: string | null },
  platform: string = Platform.OS,
): string {
  const dest = hasCoords(stop) ? `${stop.lat},${stop.lng}` : encodeURIComponent(stop.address);
  if (platform === "ios") return `http://maps.apple.com/?daddr=${dest}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
}
