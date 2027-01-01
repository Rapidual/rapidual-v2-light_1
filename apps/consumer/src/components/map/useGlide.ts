import { useEffect, useRef, useState } from "react";
import { milesBetween } from "@rapidual/utils";
import { useReduceMotion } from "@rapidual/ui";
import type { LatLng } from "./types";

/** Positions come about every ten seconds. The dot takes most of that to get there, so it drives instead of jumping. */
export const GLIDE_MS = 8_000;
const FRAME_MS = 50;
/** Farther than a car goes in ten seconds. That's a new fix after a gap, so go straight there. */
const JUMP_MILES = 0.6;

/** Steady at both ends, like a car. */
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Where to draw the dot right now, on its way from the last position to the newest. */
export function useGlide(to: LatLng | null, still = false): LatLng | null {
  const reduce = useReduceMotion();
  const [at, setAt] = useState(to);
  const now = useRef(to);
  const lat = to?.lat, lng = to?.lng;
  useEffect(() => {
    const put = (p: LatLng | null) => { now.current = p; setAt(p); };
    if (lat === undefined || lng === undefined) { put(null); return; }
    const end = { lat, lng }, from = now.current;
    if (!from || still || reduce || milesBetween(from, end) > JUMP_MILES) { put(end); return; }
    if (from.lat === lat && from.lng === lng) return;
    const start = Date.now();
    const timer = setInterval(() => {
      const t = Math.min(1, (Date.now() - start) / GLIDE_MS), k = ease(t);
      put(t === 1 ? end : { lat: from.lat + (lat - from.lat) * k, lng: from.lng + (lng - from.lng) * k });
      if (t === 1) clearInterval(timer);
    }, FRAME_MS);
    return () => clearInterval(timer);
  }, [lat, lng, reduce, still]);
  return at;
}
