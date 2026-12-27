import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { removeOrder } from "@/data/repo";

/**
 * Pickups the customer walked away from before saving a card. If the phone was offline,
 * the server may still have one, so it's removed as soon as there's a connection.
 */
interface Abandoned {
  ids: string[];
  /** Removes it now, or as soon as possible. */
  drop: (id: string) => Promise<void>;
  flush: () => Promise<void>;
}

export const useAbandoned = create<Abandoned>()(persist((set, get) => ({
  ids: [],
  drop: async (id) => {
    if (!get().ids.includes(id)) set((s) => ({ ids: [...s.ids, id] }));
    await get().flush();
  },
  flush: async () => {
    for (const id of get().ids) {
      if ((await removeOrder(id, "never booked")) !== "unknown") set((s) => ({ ids: s.ids.filter((i) => i !== id) }));
    }
  },
}), { name: "rapidual.abandoned", storage: createJSONStorage(() => AsyncStorage), partialize: (s) => ({ ids: s.ids }) }));
