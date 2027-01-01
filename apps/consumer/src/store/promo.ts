import { create } from "zustand";
import { checkPromo, fetchOffers, type AppliedPromo, type LaundryOffer } from "@/lib/promo";

interface PromoState {
  promo: AppliedPromo | null;
  offers: LaundryOffer[];
  checking: boolean;
  error: string | null;
  /** True when the server accepted the code. */
  apply: (raw: string) => Promise<boolean>;
  clear: () => void;
  hydrateOffers: () => Promise<void>;
  reset: () => void;
}

/** Only the newest check may change the price. */
let generation = 0;

export const usePromo = create<PromoState>((set) => ({
  promo: null,
  offers: [],
  checking: false,
  error: null,
  apply: async (raw) => {
    const mine = ++generation;
    set({ checking: true, error: null });
    const result = await checkPromo(raw);
    if (mine !== generation) return false;
    if (result.status === "applied") {
      set({ promo: result.promo, checking: false });
      return true;
    }
    set({ checking: false, error: result.message });
    return false;
  },
  clear: () => {
    generation += 1;
    set({ promo: null, checking: false, error: null });
  },
  hydrateOffers: async () => {
    const mine = generation;
    const offers = await fetchOffers();
    if (mine === generation) set({ offers });
  },
  reset: () => {
    generation += 1;
    set({ promo: null, offers: [], checking: false, error: null });
  },
}));
