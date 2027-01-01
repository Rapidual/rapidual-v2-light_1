import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { supabase } from "@/lib/supabase";

/** What's on for laundry that isn't right, scanning clean bags out, and each bag's own times. Off until the server says on. */
export interface CareSwitches { enabled: boolean; outtake: boolean; bagTimes: boolean }
const OFF: CareSwitches = { enabled: false, outtake: false, bagTimes: false };
const useStore = create<CareSwitches>()(persist((): CareSwitches => OFF, { name: "rapidual.laundry-care", storage: createJSONStorage(() => AsyncStorage) }));

export async function refreshCare(): Promise<void> {
  try {
    const { data, error, status } = await supabase.rpc("laundry_care");
    // An older server doesn't have it, and that's off. No answer at all changes nothing.
    if (error && status !== 404) return;
    const r = (error ? {} : data ?? {}) as Record<string, unknown>;
    useStore.setState({ enabled: r.enabled === true, outtake: r.outtake === true, bagTimes: r.bag_times === true });
  } catch {
    // No signal. Keep what we had.
  }
}
export const forgetCare = () => useStore.setState(OFF);
export function useCare(part: keyof CareSwitches): boolean {
  useEffect(() => { void refreshCare(); }, []);
  return useStore((s) => s[part]);
}
