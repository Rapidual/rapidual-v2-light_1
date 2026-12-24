import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";

export const CART_STORAGE_KEY = "rapidual-cart";

interface CartState {
  items: Record<string, number>; // productId -> qty
  add: (productId: string) => void;
  dec: (productId: string) => void;
  remove: (productId: string) => void;
  clear: () => void;
  count: () => number;
}

export const useCart = create<CartState>()(
  persist(
    (set, get) => ({
  items: {},
  add: (id) => set((s) => ({ items: { ...s.items, [id]: (s.items[id] ?? 0) + 1 } })),
  dec: (id) =>
    set((s) => {
      const next = (s.items[id] ?? 0) - 1;
      const items = { ...s.items };
      if (next <= 0) delete items[id];
      else items[id] = next;
      return { items };
    }),
  remove: (id) =>
    set((s) => {
      const items = { ...s.items };
      delete items[id];
      return { items };
    }),
  clear: () => set({ items: {} }),
  count: () => Object.values(get().items).reduce((a, b) => a + b, 0),
    }),
    { name: CART_STORAGE_KEY, storage: createJSONStorage(() => AsyncStorage), partialize: (s) => ({ items: s.items }) },
  ),
);
