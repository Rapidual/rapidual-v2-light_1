import { Platform } from "react-native";

/** A stop can be opened in maps from coordinates, or from the street address. */
export function navigationUrl(
  stop: { lat: number | null; lng: number | null; address: string },
  platform: string = Platform.OS,
): string {
  const dest = stop.lat != null && stop.lng != null
    ? `${stop.lat},${stop.lng}`
    : encodeURIComponent(stop.address);
  if (platform === "ios") return `http://maps.apple.com/?daddr=${dest}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
}
