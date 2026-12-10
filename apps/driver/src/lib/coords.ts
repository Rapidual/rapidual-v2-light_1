import type { ManifestStop } from "@rapidual/shared";

export function hasCoords(stop: ManifestStop): stop is ManifestStop & { lat: number; lng: number } {
  return typeof stop.lat === "number" && typeof stop.lng === "number" && Number.isFinite(stop.lat) && Number.isFinite(stop.lng);
}
