import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { supabase } from "@/lib/supabase";

/** Swaps, stock by barcode, and a store's week. Off until the server says on. */
const usePlus = create<{ on: boolean }>()(persist((): { on: boolean } => ({ on: false }), { name: "rapidual.shop-plus", storage: createJSONStorage(() => AsyncStorage) }));
/** Kept on the phone, so a slow answer doesn't make things blink in. */
export function useShopPlus(): boolean {
  useEffect(() => {
    void (async () => {
      try {
        const { data, error, status } = await supabase.rpc("shop_plus");
        // An older server doesn't have it, and that's off. No answer at all changes nothing.
        const on = error ? (status === 404 ? false : null) : data === true;
        if (on !== null && usePlus.getState().on !== on) usePlus.setState({ on });
      } catch {
        // No signal. Keep what we had.
      }
    })();
  }, []);
  return usePlus((s) => s.on);
}
