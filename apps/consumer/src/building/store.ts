import { create } from "zustand";
import { fetchMyBuildings, type MyBuilding } from "./data";

/** Which building they're working in. Most people have one. */
export const useBuilding = create<{ list: MyBuilding[]; status: "loading" | "error" | "ready"; chosen: string | null; load: () => Promise<void>; choose: (id: string) => void; reset: () => void }>()((set, get) => ({
  list: [], status: "loading", chosen: null,
  load: async () => {
    const found = await fetchMyBuildings();
    if (found === null) { if (get().list.length === 0) set({ status: "error" }); return; }
    set({ list: found === "old" ? [] : found, status: "ready" });
  },
  choose: (id) => set({ chosen: id }),
  reset: () => set({ list: [], status: "loading", chosen: null }),
}));
export const useHere = (): MyBuilding | null => useBuilding((s) => s.list.find((b) => b.id === s.chosen) ?? s.list[0] ?? null);
