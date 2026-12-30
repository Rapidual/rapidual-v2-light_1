import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { Item } from "./data";

/** What they put in, and the price they saw. The server has the real price, and the cart says when it changed. */
export interface CartLine { chainId: string; name: string; seenCents: number; qty: number; maxQty: number }
export type Handoff = "door" | "doorman" | "hand";
interface Cart {
  lines: Record<string, CartLine>;
  /** Kept for next time. Only the driver on this delivery ever sees it. */
  handoff: Handoff; gateCode: string; note: string;
  /** Bring it with their laundry, for less. */
  bundle: boolean;
  set: (item: Pick<Item, "id" | "chainId" | "name" | "priceCents" | "maxQty">, qty: number) => void;
  remove: (ids: readonly string[]) => void;
  accept: (prices: Readonly<Record<string, number>>) => void;
  door: (change: Partial<Pick<Cart, "handoff" | "gateCode" | "note">>) => void;
  setBundle: (on: boolean) => void;
}
export const useCart = create<Cart>()(persist((set) => ({
  lines: {}, handoff: "door", gateCode: "", note: "", bundle: false,
  set: (item, qty) => set((s) => {
    const { [item.id]: _was, ...rest } = s.lines;
    return { lines: qty <= 0 ? rest : { ...s.lines, [item.id]: { chainId: item.chainId, name: item.name, seenCents: item.priceCents, maxQty: item.maxQty, qty: Math.min(item.maxQty, qty) } } };
  }),
  remove: (ids) => set((s) => ({ lines: Object.fromEntries(Object.entries(s.lines).filter(([id]) => !ids.includes(id))) })),
  accept: (prices) => set((s) => ({ lines: Object.fromEntries(Object.entries(s.lines).map(([id, l]) => [id, { ...l, seenCents: prices[id] ?? l.seenCents }])) })),
  door: (change) => set(change),
  setBundle: (bundle) => set({ bundle }),
}), { name: "rapidual.same-day-cart", storage: createJSONStorage(() => AsyncStorage), partialize: ({ lines, handoff, gateCode, note, bundle }) => ({ lines, handoff, gateCode, note, bundle }) }));

/** Another person on this phone doesn't get the last one's cart or gate code. */
export const forgetCart = (): void => { useCart.setState({ lines: {}, handoff: "door", gateCode: "", note: "", bundle: false }); };
export const cartCount = (s: Pick<Cart, "lines">): number => Object.values(s.lines).reduce((n, l) => n + l.qty, 0);
export const cartCents = (s: Pick<Cart, "lines">): number => Object.values(s.lines).reduce((n, l) => n + l.qty * l.seenCents, 0);
export const cartChains = (s: Pick<Cart, "lines">): string[] => [...new Set(Object.values(s.lines).map((l) => l.chainId))];
