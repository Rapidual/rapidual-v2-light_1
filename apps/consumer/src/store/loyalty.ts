import { create } from "zustand";
import { fetchPoints } from "@/data/repo";

interface LoyaltyState {
  /** Sum of the customer's loyalty_ledger rows. Null until a read succeeds. */
  points: number | null;
  status: "loading" | "ready" | "error";
  hydrate: () => Promise<void>;
  reset: () => void;
}

let generation = 0;

/**
 * Read-only. The server writes loyalty_ledger, so the app never adds or spends
 * points and never shows a balance the ledger does not hold.
 */
export const useLoyalty = create<LoyaltyState>((set, get) => ({
  points: null,
  status: "loading",
  hydrate: async () => {
    const mine = generation;
    let points: number | null = null;
    try {
      points = await fetchPoints();
    } catch {
      points = null;
    }
    if (mine !== generation) return;
    if (points !== null) set({ points, status: "ready" });
    else if (get().points === null) set({ status: "error" });
  },
  reset: () => {
    generation += 1;
    set({ points: null, status: "loading" });
  },
}));
