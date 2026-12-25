import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { supabase } from "@/lib/supabase";
import { RETAIL_PARTNERS, type RetailPartner } from "./retailers";

/** Every big store the app could name, for the admin to approve. Shoppers never see this list. */
export const BIG_STORES: readonly RetailPartner[] = RETAIL_PARTNERS.filter((p) => p.available);

const ids = (data: unknown): string[] => (Array.isArray(data) ? data.filter((x): x is string => typeof x === "string") : []);
const useStore = create<{ approved: string[] }>()(persist(() => ({ approved: [] as string[] }), { name: "rapidual.big-stores", storage: createJSONStorage(() => AsyncStorage) }));
let asked = 0;
export const rememberBigStores = (approved: string[]): void => { useStore.setState({ approved }); };

/** Many screens ask. The server is asked once a minute at most. */
export async function refreshBigStores(now = Date.now()): Promise<void> {
  if (now - asked < 60_000) return;
  asked = now;
  try {
    const { data, error, status } = await supabase.rpc("big_stores");
    // An older server doesn't have it, and that's nobody approved. No answer at all changes nothing.
    if (!error || status === 404) rememberBigStores(error ? [] : ids(data));
    else asked = 0;
  } catch {
    asked = 0;
  }
}
export const forgetBigStores = (): void => { asked = 0; rememberBigStores([]); };
export const isApproved = (id: string): boolean => useStore.getState().approved.includes(id);

/** The big stores Thomas has approved. Nobody, until he says so. */
export function useBigStores(): RetailPartner[] {
  useEffect(() => { void refreshBigStores(); }, []);
  const approved = useStore((s) => s.approved);
  return useMemo(() => BIG_STORES.filter((p) => approved.includes(p.id)), [approved]);
}

/** Null when it saved, or what to say. */
export async function approveBigStore(id: string, on: boolean): Promise<string | null> {
  try {
    const { data, error } = await supabase.rpc("set_big_store", { p_store: id, p_approved: on });
    if (error) return "That didn't save. Try again.";
    rememberBigStores(ids(data));
    return null;
  } catch {
    return "You're offline. That wasn't saved.";
  }
}
