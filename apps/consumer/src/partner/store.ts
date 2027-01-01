import { create } from "zustand";
import { fetchMyPartner, type MyPartner, type MyStore } from "./data";

interface PartnerState {
  status: "loading" | "ready" | "error";
  /** Null means this person has no store account. */
  partner: MyPartner | null;
  storeId: string | null;
  load: () => Promise<void>;
  choose: (storeId: string) => void;
  reset: () => void;
}
let asked = 0;

/** The signed-in person's store account, and which of their stores is on screen. */
export const usePartner = create<PartnerState>((set) => ({
  status: "loading",
  partner: null,
  storeId: null,
  load: async () => {
    const mine = (asked += 1);
    const partner = await fetchMyPartner();
    if (mine !== asked) return;
    set((s) => {
      // What's on screen stays when a refresh fails.
      if (partner === undefined) return s.status === "ready" ? s : { status: "error" };
      const stores = partner?.stores ?? [];
      return { status: "ready", partner, storeId: stores.some((x) => x.id === s.storeId) ? s.storeId : stores[0]?.id ?? null };
    });
  },
  choose: (storeId) => set({ storeId }),
  reset: () => { asked += 1; set({ status: "loading", partner: null, storeId: null }); },
}));
export const currentStore = (s: PartnerState): MyStore | null => s.partner?.stores.find((x) => x.id === s.storeId) ?? null;
