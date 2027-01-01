import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { metersBetween } from "@rapidual/utils";
import { sendArrivals, type Arrival } from "@/staff/data/routePlan";

/** The engine's own radius (routing_arrival.geofence_m). It checks again and refuses anything farther. */
export const GEOFENCE_M = 75;
/** More than a driver could do with no signal. Past it, the oldest go. */
const MAX_WAITING = 100;

interface ArrivalState {
  /** Kept apart from the outbox. A stop must never wait on this. */
  waiting: (Arrival & { userId: string })[];
  /** Stops already recorded, so standing at a door doesn't send it again. */
  seen: string[];
  /** They're at this stop: the phone is within reach of it, or they started working there. */
  arrived: (userId: string, stopId: string, source: Arrival["source"], at: { lat: number; lng: number } | null) => void;
  flush: (userId: string) => Promise<void>;
}

let sending = false;

export const useArrivals = create<ArrivalState>()(persist((set, get) => ({
  waiting: [],
  seen: [],

  arrived: (userId, stopId, source, at) => {
    if (get().seen.includes(stopId)) return;
    const arrival = { userId, stopId, source, eventId: Crypto.randomUUID(), observedAt: new Date().toISOString(), lat: at?.lat ?? null, lng: at?.lng ?? null };
    set((s) => ({ seen: [...s.seen, stopId].slice(-MAX_WAITING), waiting: [...s.waiting, arrival].slice(-MAX_WAITING) }));
    void get().flush(userId);
  },

  flush: async (userId) => {
    const mine = get().waiting.filter((a) => a.userId === userId);
    if (sending || mine.length === 0) return;
    sending = true;
    try {
      const late = mine.some((a) => Date.now() - Date.parse(a.observedAt) > 30_000);
      if (await sendArrivals(userId, mine, late)) {
        const gone = new Set(mine.map((a) => a.eventId));
        set((s) => ({ waiting: s.waiting.filter((a) => !gone.has(a.eventId)) }));
      }
    } finally {
      sending = false;
    }
  },
}), {
  name: "rapidual.arrivals",
  storage: createJSONStorage(() => AsyncStorage),
  partialize: ({ waiting, seen }) => ({ waiting, seen }),
}));

/** The stop being driven to. The background task has no screen to ask. */
let target: { userId: string; stopId: string; lat: number; lng: number } | null = null;
export const setArrivalTarget = (next: typeof target) => { target = next; };

/** Called with every position fix, on screen or not. */
export function noticeArrival(at: { lat: number; lng: number }): void {
  if (target && metersBetween(at, target) <= GEOFENCE_M) useArrivals.getState().arrived(target.userId, target.stopId, "geofence", at);
}
