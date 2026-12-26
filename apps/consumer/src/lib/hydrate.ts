import { usePartner } from "@/partner/store";
import { forgetLastSeen } from "@/lib/lastSeen";
import { forgetCare } from "@/lib/care";
import { forgetDelight } from "@/lib/delight";
import { forgetBigStores } from "@/data/bigStores";
import { useFavorites } from "@/shop/plus";
import { useShopCart } from "@/store/shopCart";
import { useEffect } from "react";
import { supabase } from "./supabase";
import { useLoyalty } from "@/store/loyalty";
import { useActivity } from "@/store/activity";
import { useRecurring } from "@/store/recurring";
import { useNotifications } from "@/store/notifications";
import { useImpact } from "@/store/impact";
import { useWallet } from "@/store/wallet";
import { useBooking } from "@/store/booking";
import { usePromo } from "@/store/promo";
import { useRoles } from "@/store/roles";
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
  useShopCart.getState().clear();
  useFavorites.getState().forget();
  forgetDelight();
  forgetBigStores();
  forgetCare();
  void forgetLastSeen();
  usePartner.getState().reset();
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
    load: "idle", addresses: [], addressId: null, dateISO: null, windowId: null, bagCount: null,
    bagsMatchLast: false, days: [], slots: [], card: null, cardLoad: "idle", step: "review", pendingOrderId: null,
  });
}

async function pullStores(): Promise<void> {
  await hydrateAll();
}

export function useLiveHydration(): void {
  useEffect(() => {
    void pullStores().catch(() => undefined);
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        resetAll();
        return;
      }
      if (event === "SIGNED_IN") useWallet.getState().reset();
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") void pullStores().catch(() => undefined);
    });
    return () => sub.subscription.unsubscribe();
  }, []);
}
