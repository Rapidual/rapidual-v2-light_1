import { useEffect, useState } from "react";
import { AppState } from "react-native";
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
    // Timers sleep with the phone. Without this, "on the map now" would be from before it locked.
    const back = AppState.addEventListener("change", (s) => { if (s === "active") setNow(Date.now()); });
    return () => { clearInterval(timer); back.remove(); };
  }, [every, on]);
  return now;
}

/**
 * `key` is the trip. A new one starts with nothing. `beat` changes with every answer, even when the driver
 * hasn't moved, so "this is from 4:12 PM" is when we last heard, not when they last moved.
 */
export function useLiveSpot(key: string | null, at: LatLng | null, reachable: boolean, beat: unknown = null): LiveSpot {
  const [last, setLast] = useState<{ key: string; spot: LatLng; seenAt: number } | null>(null);
  const lat = at?.lat, lng = at?.lng;
  useEffect(() => {
    if (key && reachable && lat !== undefined && lng !== undefined) setLast({ key, spot: { lat, lng }, seenAt: Date.now() });
  }, [beat, key, lat, lng, reachable]);
  const seen = last?.key === key ? last : null;
  const here = key && reachable && lat !== undefined && lng !== undefined;
  return {
    spot: here ? { lat, lng } : seen?.spot ?? null,
    seenAt: seen?.seenAt ?? null,
    signal: !reachable ? "phone_quiet" : here ? "live" : seen ? "driver_quiet" : "none",
  };
}
