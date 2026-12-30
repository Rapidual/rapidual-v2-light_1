import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { supabase } from "./supabase";

type Switch = "partner_codes" | "order_help";
const OFF: Record<Switch, boolean> = { partner_codes: false, order_help: false };
/** What's on for this person. Off until the server says on, and remembered so a screen doesn't jump. */
const useStore = create<Record<Switch, boolean>>()(persist(() => OFF, { name: "rapidual.switches", storage: createJSONStorage(() => AsyncStorage) }));
let at = 0;
export async function refreshSwitches(): Promise<void> {
  if (Date.now() - at < 60_000) return;
  at = Date.now();
  try {
    const { data, error, status } = await supabase.rpc("my_switches");
    // An older server doesn't have it, and that's off. No answer at all changes nothing.
    if (error && status !== 404) { at = 0; return; }
    const r = (error ? {} : data ?? {}) as Partial<Record<Switch, unknown>>;
    useStore.setState({ partner_codes: r.partner_codes === true, order_help: r.order_help === true });
  } catch {
    at = 0;
  }
}
export const forgetSwitches = (): void => { at = 0; useStore.setState(OFF); };
export function useSwitch(key: Switch): boolean {
  useEffect(() => { void refreshSwitches(); }, []);
  return useStore((s) => s[key]);
}
