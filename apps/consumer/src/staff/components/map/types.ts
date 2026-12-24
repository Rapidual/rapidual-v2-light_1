import type { ManifestStop } from "@rapidual/shared";

/** The middle of the pilot area, for a map with no stops and no GPS fix yet. */
export const NEWPORT_BEACH = { lat: 33.6189, lng: -117.9298 };

export interface ManifestMapProps {
  stops: ManifestStop[];
  /** Null before the first GPS fix. */
  driver: { lat: number; lng: number } | null;
  height?: number;
  /** Fills its parent, with no frame. Centers on the driver, or Newport Beach before the first fix. */
  fill?: boolean;
  /** Space a panel covers at the bottom, so the driver stays in view above it. */
  coveredBottom?: number;
}
