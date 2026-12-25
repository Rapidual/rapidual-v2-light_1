import { useEffect, useRef, useState } from "react";
import type { LatLng } from "@/components/map/types";

/**
 * live: where the driver is now.
 * driver_quiet: their phone has gone quiet. The spot is the last one we had.
 * phone_quiet: this phone can't reach us, so nothing on screen is current.
 * none: we haven't had a position yet.
 */
export type Signal = "live" | "driver_quiet" | "phone_quiet" | "none";
export interface LiveSpot { spot: LatLng | null; signal: Signal; seenAt: number | null }

/** Three answers missed in a row. */
export const QUIET_MS = 30_000;
const TICK_MS = 5_000;

/** The time, again every few seconds, so minutes count down and "live" can't outlive the signal. */
export function useNow(on: boolean, every = TICK_MS): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every, on]);
  return now;
}

/** `key` is the trip. A new one starts with nothing. */
export function useLiveSpot(key: string | null, at: LatLng | null, reachable: boolean): LiveSpot {
  const last = useRef<{ key: string | null; spot: LatLng; seenAt: number } | null>(null);
  if (last.current && last.current.key !== key) last.current = null;
  const lat = at?.lat, lng = at?.lng;
  if (key && reachable && lat !== undefined && lng !== undefined) last.current = { key, spot: { lat, lng }, seenAt: Date.now() };
  const seen = last.current;
  return {
    spot: seen?.spot ?? null,
    seenAt: seen?.seenAt ?? null,
    signal: !reachable ? "phone_quiet" : lat !== undefined ? "live" : seen ? "driver_quiet" : "none",
  };
}
