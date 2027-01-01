import { create } from "zustand";
import { fetchImpact, type ImpactSnapshot } from "@/data/repo";

export type ImpactStatus = "loading" | "ready" | "error";

/** Successful reads are reused for five minutes. Try again passes force. */
export const IMPACT_STALE_MS = 5 * 60 * 1000;

interface ImpactState {
  /** Null until a successful read. A failed or offline fetch does not become zeros. */
  snapshot: ImpactSnapshot | null;
  status: ImpactStatus;
  fetchedAt: number | null;
  hydrate: (force?: boolean) => Promise<void>;
  reset: () => void;
}

let generation = 0;

export const useImpact = create<ImpactState>((set, get) => ({
  snapshot: null,
  status: "loading",
  fetchedAt: null,
  hydrate: async (force = false) => {
    const current = get();
    if (
      !force &&
      current.status === "ready" &&
      current.snapshot &&
      current.fetchedAt != null &&
      Date.now() - current.fetchedAt < IMPACT_STALE_MS
    ) {
      return;
    }
    const mine = generation;
    const live = await fetchImpact();
    if (mine !== generation) return;
    if (live) {
      set({ snapshot: live, status: "ready", fetchedAt: Date.now() });
      return;
    }
    // Keep the last successful read. Only the first failure is an error.
    set((s) => (s.status === "ready" ? s : { status: "error" }));
  },
  reset: () => {
    generation += 1;
    set({ snapshot: null, status: "loading", fetchedAt: null });
  },
}));
