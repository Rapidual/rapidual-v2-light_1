import { create } from "zustand";
import { isServiceWeekday } from "@rapidual/shared";
import { fetchStanding, saveStanding } from "@/data/repo";

interface RecurringState {
  active: boolean;
  weekday: number; // 0 = Sun … 6 = Sat
  bags: number;
  hydrate: () => Promise<void>;
  setActive: (b: boolean) => void;
  setWeekday: (d: number) => void;
  setBags: (n: number) => void;
  reset: () => void;
}

const EMPTY = { active: false, weekday: 2, bags: 1 };

const sync = (s: { active: boolean; weekday: number; bags: number }) => void saveStanding(s); // no-op offline

export const useRecurring = create<RecurringState>((set, get) => ({
  ...EMPTY,
  hydrate: async () => {
    const live = await fetchStanding();
    // A weekend day saved before the Monday to Friday week is no longer a day we drive.
    if (live) set(isServiceWeekday(live.weekday) ? live : { ...live, active: false, weekday: EMPTY.weekday });
  },
  setActive: (active) => { set({ active }); sync({ ...get(), active }); },
  setWeekday: (weekday) => { set({ weekday }); sync({ ...get(), weekday }); },
  setBags: (bags) => { const b = Math.max(1, bags); set({ bags: b }); sync({ ...get(), bags: b }); },
  reset: () => set(EMPTY),
}));
