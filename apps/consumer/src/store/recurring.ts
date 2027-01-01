import { create } from "zustand";
import { isServiceWeekday } from "@rapidual/shared";
import { fetchStanding, saveStanding, type Standing } from "@/data/repo";

interface RecurringState extends Standing {
  /** Nothing can be changed until it's "ready", or a tap would save blanks over their real day. */
  load: "loading" | "ready" | "error";
  /** The last change didn't reach the server, and was put back. */
  unsaved: boolean;
  hydrate: () => Promise<void>;
  change: (next: Partial<Standing>) => void;
  reset: () => void;
}

const EMPTY: Standing = { active: false, weekday: 2, bags: 1 };
const only = ({ active, weekday, bags }: Standing): Standing => ({ active, weekday, bags });

/** What the server has. */
let saved: Standing = EMPTY;
let saving = false;
/** Goes up when someone else signs in, so a slow answer for the last person is dropped. */
let turn = 0;

export const useRecurring = create<RecurringState>((set, get) => {
  /** One save at a time, always ending with the latest. Quick taps used to race, and any of them could land last. */
  const save = async () => {
    if (saving) return;
    saving = true;
    const mine = turn;
    try {
      let next = only(get());
      while (mine === turn && (next.active !== saved.active || next.weekday !== saved.weekday || next.bags !== saved.bags)) {
        const ok = await saveStanding(next).catch(() => false);
        if (mine !== turn) return;
        if (!ok) { set({ ...saved, unsaved: true }); return; }
        saved = next;
        next = only(get());
      }
    } finally {
      if (mine === turn) saving = false;
    }
  };
  return {
    ...EMPTY,
    load: "loading",
    unsaved: false,
    hydrate: async () => {
      const mine = turn;
      const live = await fetchStanding().catch(() => null);
      if (mine !== turn || saving) return;
      if (!live) { if (get().load !== "ready") set({ load: "error" }); return; }
      saved = live === "none" ? EMPTY : live;
      // A weekend day saved before the Monday to Friday week is no longer a day we drive.
      if (!isServiceWeekday(saved.weekday)) saved = { ...saved, active: false, weekday: EMPTY.weekday };
      set({ ...saved, load: "ready" });
    },
    change: (next) => {
      if (get().load !== "ready") return;
      set({ ...next, bags: Math.max(1, next.bags ?? get().bags), unsaved: false });
      void save();
    },
    reset: () => { turn += 1; saving = false; saved = EMPTY; set({ ...EMPTY, load: "loading", unsaved: false }); },
  };
});
