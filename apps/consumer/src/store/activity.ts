import { create } from "zustand";
import type { ActivityItem } from "@/data/activityTypes";
import { cancelOrder, fetchActivity } from "@/data/repo";

export type ActivityLoad = "loading" | "ready" | "error";

interface ActivityState {
  items: ActivityItem[];
  /** Only "ready" means an empty list is a real empty list. */
  status: ActivityLoad;
  /** True once the customer's own orders have loaded. */
  live: boolean;
  hydrate: () => Promise<void>;
  /** Removes the row only after the server deleted the pickup. */
  cancel: (id: string) => Promise<boolean>;
  markRated: (id: string) => void;
  /** Sign-out. The next customer on this phone must not see these orders. */
  reset: () => void;
}

/** Drops a response that started before a sign-out. */
let generation = 0;

export const useActivity = create<ActivityState>((set, get) => ({
  items: [],
  status: "loading",
  live: false,
  hydrate: async () => {
    const mine = generation;
    if (get().status === "error") set({ status: "loading" });
    let rows: ActivityItem[] | null = null;
    try {
      rows = await fetchActivity();
    } catch {
      rows = null;
    }
    if (mine !== generation) return;
    if (rows) set({ items: rows, status: "ready", live: true });
    // A failed refresh keeps the last real list. Only a first failure is an error.
    else if (!get().live) set({ status: "error" });
  },
  cancel: async (id) => {
    let ok = false;
    try {
      ok = await cancelOrder(id);
    } catch {
      ok = false;
    }
    if (ok) set((s) => ({ items: s.items.filter((a) => a.id !== id) }));
    return ok;
  },
  markRated: (id) => set((s) => ({ items: s.items.map((a) => (a.id === id ? { ...a, rated: true } : a)) })),
  reset: () => {
    generation += 1;
    set({ items: [], status: "loading", live: false });
  },
}));
