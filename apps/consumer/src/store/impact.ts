import { create } from "zustand";
import { fetchImpact, type ImpactSnapshot } from "@/data/repo";

export type ImpactStatus = "loading" | "ready" | "error";

interface ImpactState {
  /** Null until a successful read. A failed or offline fetch does not become zeros. */
  snapshot: ImpactSnapshot | null;
  status: ImpactStatus;
  hydrate: () => Promise<void>;
}

export const useImpact = create<ImpactState>((set) => ({
  snapshot: null,
  status: "loading",
  hydrate: async () => {
    const live = await fetchImpact();
    if (live) {
      set({ snapshot: live, status: "ready" });
      return;
    }
    // Keep the last successful read. Only the first failure is an error.
    set((s) => (s.status === "ready" ? s : { status: "error" }));
  },
}));
