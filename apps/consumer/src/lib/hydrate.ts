import { useEffect } from "react";
import { supabase } from "./supabase";
import { useLoyalty } from "@/store/loyalty";
import { useActivity } from "@/store/activity";
import { useRecurring } from "@/store/recurring";
import { useNotifications } from "@/store/notifications";
import { useImpact } from "@/store/impact";
import { useWallet } from "@/store/wallet";

/** Pulls every live-backed store once per sign-in. Failures stay in each store. */
export async function hydrateAll(): Promise<void> {
  await Promise.allSettled([
    useLoyalty.getState().hydrate(),
    useActivity.getState().hydrate(),
    useRecurring.getState().hydrate(),
    useNotifications.getState().hydrate(),
    useImpact.getState().hydrate(),
    useWallet.getState().hydrate(),
  ]);
}

async function pullStores(): Promise<void> {
  await hydrateAll();
}

export function useLiveHydration(): void {
  useEffect(() => {
    void pullStores().catch(() => undefined);
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        useWallet.getState().reset();
        return;
      }
      if (event === "SIGNED_IN") useWallet.getState().reset();
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") void pullStores().catch(() => undefined);
    });
    return () => sub.subscription.unsubscribe();
  }, []);
}
