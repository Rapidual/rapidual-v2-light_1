import { useBuilding } from "@/building/store";
import { usePartner } from "@/partner/store";
import { forgetLastSeen } from "@/lib/lastSeen";
import { forgetCare } from "@/lib/care";
import { forgetSwitches } from "@/lib/switches";
import { forgetDelight } from "@/lib/delight";
import { forgetCart } from "@/sameday/cart";
import { forgetAutopilot } from "@/autopilot/data";
import { forgetStory } from "@/impact/story";
import { forgetUpdates } from "@/updates/data";
import { forgetDriverPay } from "@/staff/data/driverPay";
import { forgetAddOn } from "@/addon/data";
import { useBench } from "@/staff/store/bench";
import { useMissing } from "@/staff/store/missing";
import { forgetSaved } from "@/saved/data";
import { forgetSameDay } from "@/sameday/useSameDay";
import { useEffect } from "react";
import { supabase } from "./supabase";
import { ownerId } from "./live";
import { forgetSeen } from "./seen";
import { forgetHome } from "./lastHome";
import { useLoyalty } from "@/store/loyalty";
import { useActivity } from "@/store/activity";
import { useRecurring } from "@/store/recurring";
import { useNotifications } from "@/store/notifications";
import { useImpact } from "@/store/impact";
import { useWallet } from "@/store/wallet";
import { useBooking } from "@/store/booking";
import { usePromo } from "@/store/promo";
import { useRoles } from "@/store/roles";
import { useSession } from "@/store/session";
import { forgetEarningsCache } from "@/staff/data/earnings";
import { useOps } from "@/staff/store/manifest";

/** Pulls every live-backed store once per sign-in. Failures stay in each store. */
export async function hydrateAll(): Promise<void> {
  await Promise.allSettled([
    useLoyalty.getState().hydrate(),
    useActivity.getState().hydrate(),
    useRecurring.getState().hydrate(),
    useNotifications.getState().hydrate(),
    useImpact.getState().hydrate(),
    useWallet.getState().hydrate(),
    usePromo.getState().hydrateOffers(),
  ]);
}

/** Clears one customer's data so the next sign-in on this phone starts empty. */
export function resetAll(): void {
  pulled = null;
  forgetSeen();
  forgetHome();
  forgetCart();
  forgetSameDay();
  forgetDelight();
  forgetStory();
  forgetUpdates();
  forgetCare();
  forgetSwitches();
  forgetSaved();
  useBench.getState().forget();
  useMissing.getState().forget();
  forgetAddOn();
  forgetDriverPay();
  forgetAutopilot();
  void forgetLastSeen();
  usePartner.getState().reset();
  useBuilding.getState().reset();
  useLoyalty.getState().reset();
  useActivity.getState().reset();
  useRecurring.getState().reset();
  useNotifications.getState().reset();
  useImpact.getState().reset();
  useWallet.getState().reset();
  usePromo.getState().reset();
  // The next person must not see this one's jobs, route, or pay.
  useRoles.getState().reset();
  void useOps.getState().hydrate();
  void forgetEarningsCache(null);
  useBooking.setState({
    load: "idle", loadedAt: 0, addresses: [], addressId: null, dateISO: null, windowId: null, bagCount: null,
    bagsMatchLast: false, days: [], slots: [], card: null, cardLoad: "idle", step: "review", pendingOrderId: null,
  });
}

/** Opening the app says "signed in" two or three times. Loading everything once is enough. */
const ONCE_MS = 10_000;
let pulled: { who: string; at: number } | null = null;
async function pullStores(): Promise<void> {
  const who = await ownerId();
  // Nobody's signed in, so there's nothing to load. Asking anyway only got refusals on the welcome page.
  const { session, initializing } = useSession.getState();
  if (!who && !session && !initializing) return;
  if (who && pulled?.who === who && Date.now() - pulled.at < ONCE_MS) return;
  pulled = who ? { who, at: Date.now() } : null;
  await hydrateAll();
}

export function useLiveHydration(): void {
  useEffect(() => {
    void pullStores().catch(() => undefined);
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        resetAll();
        return;
      }
      // Opening the app says "signed in" for the person who was here already. Only someone new clears the cards.
      const who = session?.user?.id;
      if (event === "SIGNED_IN" && (!who || pulled?.who !== who)) {
        useWallet.getState().reset();
        pulled = who ? { who, at: Date.now() } : null;
        void hydrateAll().catch(() => undefined);
        return;
      }
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") void pullStores().catch(() => undefined);
    });
    return () => sub.subscription.unsubscribe();
  }, []);
}
