import type { ManifestStop } from "@rapidual/shared";

export interface ManifestMapProps {
  stops: (ManifestStop & { lat: number; lng: number })[];
  driver: { lat: number; lng: number } | null;
  height?: number;
}
