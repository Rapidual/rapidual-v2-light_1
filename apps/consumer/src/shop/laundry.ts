import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** Laundry going out with a store order. Its day and window are booking's own, so changing one place changes both. */
interface LaundryToo {
  /** How many bags, or null when there's none in this cart. */
  bags: number | null;
  /** The store order went through, and this pickup is next. Kept, so closing the app doesn't lose it. */
  after: { orderId: string; bags: number } | null;
  /** The order they placed a moment ago, in this sitting. Only that one books without another tap. */
  now: string | null;
  setBags: (bags: number | null) => void;
  ordered: (orderId: string) => void;
  /** Books once. A second look at the screen doesn't book again. */
  take: () => void;
  settle: () => void;
}

export const useLaundryToo = create<LaundryToo>()(persist((set) => ({
  bags: null,
  after: null,
  now: null,
  setBags: (bags) => set({ bags }),
  ordered: (orderId) => set((s) => (s.bags === null ? s : { bags: null, after: { orderId, bags: s.bags }, now: orderId })),
  take: () => set({ now: null }),
  settle: () => set({ after: null, now: null }),
}), { name: "rapidual.laundry-too", storage: createJSONStorage(() => AsyncStorage), partialize: (s) => ({ bags: s.bags, after: s.after }) }));
