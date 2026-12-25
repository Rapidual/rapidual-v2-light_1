import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { loadPlan, replan, type Trigger } from "@/staff/data/routePlan";
import { ocToday } from "@/staff/lib/ocDate";
import { reordered, type DrivePlan } from "@/staff/route/plan";

interface PlanState {
  userId: string;
  /** Off unless the server says so. Kept on the phone, so a garage doesn't change how the route looks. */
  enabled: boolean;
  offers: boolean;
  plan: DrivePlan | null;
  busy: boolean;
  /** Goes up each time the order changes, so the screen can say so once. */
  changes: number;
  load: (userId: string) => Promise<void>;
  /** Works out the rest of the day again. Without signal, the order stays as it is. */
  again: (trigger: Trigger, currentStopId: string | null, origin: { lat: number; lng: number } | null, open: readonly string[]) => Promise<void>;
  forget: () => void;
}

const nothing = { userId: "", enabled: false, offers: false, plan: null as DrivePlan | null, busy: false, changes: 0 };
/** Something changed while the engine was still answering. Ask once more after. */
let next: Parameters<PlanState["again"]> | null = null;
const ids = (plan: DrivePlan | null) => (plan?.stops ?? []).flatMap((s) => (s.id ? [s.id] : []));

export const useRoutePlan = create<PlanState>()(persist((set, get) => ({
  ...nothing,

  load: async (userId) => {
    if (get().userId !== userId) set({ ...nothing, userId });
    // Yesterday's order means nothing today.
    if (get().plan && get().plan?.date !== ocToday()) set({ plan: null });
    const answer = await loadPlan();
    if (!answer || get().userId !== userId) return;
    const { plan } = get();
    // The phone can hold a newer answer than the one the server has saved.
    const newer = plan && answer.plan && plan.date === answer.plan.date && plan.at > answer.plan.at;
    set({ enabled: answer.enabled, offers: answer.offers, plan: answer.enabled ? (newer ? plan : answer.plan ?? plan) : null });
  },

  again: async (trigger, currentStopId, origin, open) => {
    const { userId, enabled, busy } = get();
    if (!enabled || !userId) return;
    if (busy) { next = [trigger, currentStopId, origin, open]; return; }
    set({ busy: true });
    // Finished stops can come back in any order. Nobody cares.
    const left = (plan: DrivePlan | null) => ids(plan).filter((id) => open.includes(id));
    const answer = await replan(userId, trigger, currentStopId, origin);
    if (get().userId !== userId) return;
    const moved = answer !== null && reordered(left(get().plan), left(answer));
    set((s) => ({ busy: false, plan: answer ?? s.plan, changes: s.changes + (moved ? 1 : 0) }));
    const queued = next;
    next = null;
    if (queued) await get().again(...queued);
  },

  forget: () => { next = null; set(nothing); },
}), {
  name: "rapidual.route-plan",
  storage: createJSONStorage(() => AsyncStorage),
  partialize: ({ userId, enabled, offers, plan }) => ({ userId, enabled, offers, plan }),
}));
