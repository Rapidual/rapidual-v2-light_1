import { create } from "zustand";
import { acceptOffer, canTakeOffers, declineOffer, loadOffer, type Offer, type Trip } from "@/staff/data/offers";
import { refreshPayOn } from "@/staff/data/driverPay";
import { setHeartbeats } from "@/staff/lib/location";
import { useRoutePlan } from "@/staff/store/routePlan";

export interface OpenOffer extends Offer {
  /** On this phone's clock. */
  endsAt: number;
  seconds: number;
}

interface OffersState {
  /** The server says this driver can get trips. Off unless it says so. */
  allowed: boolean;
  offer: OpenOffer | null;
  trips: Trip[];
  busy: "accept" | "decline" | null;
  /** Shown in place of the offer, for a moment. */
  gone: boolean;
  error: string | null;
  check: (online: boolean) => Promise<void>;
  refresh: () => Promise<void>;
  /** The job, once it's theirs. */
  accept: () => Promise<string | null>;
  decline: () => Promise<void>;
  runOut: () => void;
  dismiss: () => void;
  reset: () => void;
}

const start = { allowed: false, offer: null, trips: [] as Trip[], busy: null, gone: false, error: null };
const hold = (offer: Offer): OpenOffer => ({ ...offer, endsAt: Date.now() + offer.secondsLeft * 1000, seconds: offer.secondsLeft });

export const useOffers = create<OffersState>((set, get) => ({
  ...start,

  check: async (online) => {
    const allowed = online && (await canTakeOffers());
    // Dispatch's map needs to know where they are too, once Drive mode is on the engine.
    // Engaged miles are measured from the same beats, for a driver paid by the route.
    setHeartbeats(allowed || (online && (useRoutePlan.getState().enabled || (await refreshPayOn()))));
    if (!online) {
      set(start);
      return;
    }
    set({ allowed });
    // A trip already taken still has to be finished, even if offers are switched off meanwhile.
    await get().refresh();
  },

  refresh: async () => {
    const read = await loadOffer();
    if (!read.ok || get().busy) return;
    const shown = get().offer;
    set({ trips: read.trips });
    if (read.offer && read.offer.id !== shown?.id) set({ offer: hold(read.offer), gone: false, error: null });
    else if (!read.offer && shown) set({ offer: null, gone: true, error: null });
  },

  accept: async () => {
    const { offer, busy } = get();
    if (!offer || busy) return null;
    set({ busy: "accept", error: null });
    const answer = await acceptOffer(offer.id);
    if (answer.result === "failed") {
      set({ busy: null, error: answer.message });
      return null;
    }
    set({ busy: null, offer: null, gone: answer.result === "gone" });
    if (answer.result === "gone") return null;
    await get().refresh();
    return answer.jobId;
  },

  decline: async () => {
    const { offer, busy } = get();
    if (!offer || busy) return;
    set({ busy: "decline" });
    // If this doesn't reach the server, the offer runs out on its own a few seconds later.
    await declineOffer(offer.id);
    set({ busy: null, offer: null, gone: false, error: null });
  },

  // An answer on its way can still land. The server's clock decides, not ours.
  runOut: () => { if (get().offer && !get().busy) set({ offer: null, gone: true, error: null }); },
  dismiss: () => set({ gone: false }),
  reset: () => { setHeartbeats(false); set(start); },
}));
