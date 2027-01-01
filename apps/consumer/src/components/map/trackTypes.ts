import type { LatLng } from "./types";

export interface TrackMapProps {
  /** Null until there's a real position. The map still shows the door. */
  driver: LatLng | null;
  destination: LatLng;
  /** The last position we have, not where they are now. It's drawn faded and doesn't move. */
  stale?: boolean;
  height?: number;
}
