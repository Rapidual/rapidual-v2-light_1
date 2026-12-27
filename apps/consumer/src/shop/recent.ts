import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export const RECENT_MOST = 6;

/** What they looked for before, on this phone only. Signing out clears it with everything else. */
export const useRecent = create<{ words: string[]; add: (word: string) => void; clear: () => void }>()(persist((set) => ({
  words: [],
  add: (word) => {
    const said = word.trim();
    if (said.length < 3) return;
    set((s) => ({ words: [said, ...s.words.filter((w) => w.toLowerCase() !== said.toLowerCase())].slice(0, RECENT_MOST) }));
  },
  clear: () => set({ words: [] }),
}), { name: "rapidual.shop-recent", storage: createJSONStorage(() => AsyncStorage), partialize: (s) => ({ words: s.words }) }));
