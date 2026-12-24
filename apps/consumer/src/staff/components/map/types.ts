import type { ManifestStop } from "@rapidual/shared";

export interface ManifestMapProps {
  stops: ManifestStop[];
  /** Null before the first GPS fix. */
  driver: { lat: number; lng: number } | null;
  height?: number;
}
