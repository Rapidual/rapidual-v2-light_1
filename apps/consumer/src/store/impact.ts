import { create } from "zustand";
import { fetchImpact, type ImpactSnapshot } from "@/data/repo";

const EMPTY: ImpactSnapshot = {
  bagsWashed: 0,
  ordersCounted: 0,
  storeStopsShared: 0,
  dualDays: 0,
  milesSaved: null,
  co2Kg: null,
  dualDaysPendingDistance: 0,
  depotConfigured: false,
  asOf: null,
  factor: null,
};

interface ImpactState {
  snapshot: ImpactSnapshot;
  hydrate: () => Promise<void>;
}

export const useImpact = create<ImpactState>((set) => ({
  snapshot: EMPTY,
  hydrate: async () => {
    const live = await fetchImpact();
    if (live) set({ snapshot: live });
  },
}));
