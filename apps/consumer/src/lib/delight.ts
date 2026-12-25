import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { supabase } from "@/lib/supabase";

/** Arrival times, messages at each step, "Pick up now" first on Home, and friend codes. Each is off until the server says on. */
export interface Delight { eta: boolean; stages: boolean; home: boolean; referrals: boolean }
const OFF: Delight = { eta: false, stages: false, home: false, referrals: false };

export function readDelight(data: unknown): Delight {
  const r = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  return { eta: r.eta === true, stages: r.stages === true, home: r.home === true, referrals: r.referrals === true };
}

const useStore = create<Delight>()(persist((): Delight => OFF, { name: "rapidual.delight", storage: createJSONStorage(() => AsyncStorage) }));
let asked = 0;
let asking: Promise<void> | null = null;

/** Many screens ask. The server is asked once a minute at most. */
export function refreshDelight(now = Date.now()): Promise<void> {
  if (asking) return asking;
  if (now - asked < 60_000) return Promise.resolve();
  asking = (async () => {
    try {
      const { data, error, status } = await supabase.rpc("delight");
      // An older server doesn't have it, and that's off. No answer at all changes nothing.
      if (error && status !== 404) return;
      asked = now;
      useStore.setState(error ? OFF : readDelight(data));
    } catch {
      // No signal. Keep what we had.
    } finally {
      asking = null;
    }
  })();
  return asking;
}
/** For tests, and for the next person on this phone. */
export const forgetDelight = () => { asked = 0; useStore.setState(OFF); };

export function useDelight(part: keyof Delight): boolean {
  useEffect(() => { void refreshDelight(); }, []);
  return useStore((s) => s[part]);
}
