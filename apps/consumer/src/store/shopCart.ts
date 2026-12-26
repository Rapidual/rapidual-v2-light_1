import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** The most of one thing in a cart. A store that counts its stock can hold it lower. */
export const MAX_EACH = 20;

/** What they put in, and the price they saw. The server has the real price, and the cart says when it changed. */
export interface CartLine {
  storeId: string; qty: number; seenCents: number; name: string;
  /** What to do if the store is out. Their money back unless they ask for a swap. */
  swap?: boolean;
}

interface ShopCart {
  lines: Record<string, CartLine>;
  add: (product: { id: string; storeId: string; name: string; priceCents: number; stock: number | null }, qty?: number) => void;
  set: (productId: string, qty: number) => void;
  setSwap: (productId: string, swap: boolean) => void;
  remove: (productIds: readonly string[]) => void;
  /** They've seen the new prices. */
  accept: (prices: Readonly<Record<string, number>>) => void;
  clear: () => void;
}

export const useShopCart = create<ShopCart>()(persist((set) => ({
  lines: {},
  add: (p, qty = 1) => set((s) => {
    const most = Math.min(MAX_EACH, p.stock ?? MAX_EACH);
    const next = Math.min(most, (s.lines[p.id]?.qty ?? 0) + qty);
    return next <= 0 ? s : { lines: { ...s.lines, [p.id]: { ...s.lines[p.id], storeId: p.storeId, name: p.name, seenCents: p.priceCents, qty: next } } };
  }),
  set: (id, qty) => set((s) => {
    const line = s.lines[id];
    if (!line) return s;
    const { [id]: _gone, ...rest } = s.lines;
    return { lines: qty <= 0 ? rest : { ...s.lines, [id]: { ...line, qty: Math.min(MAX_EACH, qty) } } };
  }),
  setSwap: (id, swap) => set((s) => (s.lines[id] ? { lines: { ...s.lines, [id]: { ...s.lines[id]!, swap } } } : s)),
  remove: (ids) => set((s) => ({ lines: Object.fromEntries(Object.entries(s.lines).filter(([id]) => !ids.includes(id))) })),
  accept: (prices) => set((s) => ({ lines: Object.fromEntries(Object.entries(s.lines).map(([id, l]) => [id, { ...l, seenCents: prices[id] ?? l.seenCents }])) })),
  clear: () => set({ lines: {} }),
}), { name: "rapidual-shop-cart", storage: createJSONStorage(() => AsyncStorage), partialize: (s) => ({ lines: s.lines }) }));

export const shopCartCount = (s: { lines: Record<string, CartLine> }): number => Object.values(s.lines).reduce((n, l) => n + l.qty, 0);
/** What it came to when each thing was added. The cart itself asks the stores again. */
export const shopCartCents = (s: { lines: Record<string, CartLine> }): number => Object.values(s.lines).reduce((n, l) => n + l.qty * l.seenCents, 0);
