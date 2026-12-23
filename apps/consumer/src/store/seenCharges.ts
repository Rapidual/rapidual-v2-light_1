import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

const KEEP = 20;

interface SeenChargesState {
  /** Orders whose charge card the customer opened or closed on Home. */
  ids: string[];
  markSeen: (orderId: string) => void;
}

/** Only hides a card on this phone. It is not a record of the charge. */
export const useSeenCharges = create<SeenChargesState>()(
  persist(
    (set) => ({
      ids: [],
      markSeen: (orderId) => set((s) => (s.ids.includes(orderId) ? s : { ids: [orderId, ...s.ids].slice(0, KEEP) })),
    }),
    { name: "rapidual-seen-charges", storage: createJSONStorage(() => AsyncStorage), partialize: (s) => ({ ids: s.ids }) },
  ),
);
