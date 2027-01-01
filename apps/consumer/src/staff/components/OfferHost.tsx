import { useEffect } from "react";
import { AppState } from "react-native";
import { useRouter } from "expo-router";
import { authorizeRealtime } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";
import { OfferSheet } from "@/staff/components/OfferSheet";
import { success } from "@/staff/lib/haptics";
import { useOps } from "@/staff/store/manifest";
import { useOffers } from "@/staff/store/offers";
import { useShift } from "@/staff/store/shift";

/** Live updates bring an offer at once. This is the backup for when they don't. */
export const POLL_MS = 4000;

/** Shows a trip offer over whatever the driver is doing, and opens the stop when they take it. */
export function OfferHost() {
  const router = useRouter();
  const online = useShift((s) => s.status === "online");
  const userId = useOps((s) => s.userId);
  const allowed = useOffers((s) => s.allowed);
  const offerId = useOffers((s) => s.offer?.id);
  const { check, refresh, reset } = useOffers.getState();

  useEffect(() => { void check(online && Boolean(userId)); }, [check, online, userId]);
  useEffect(() => reset, [reset]);

  useEffect(() => {
    if (!allowed) return;
    const poll = setInterval(() => { if (AppState.currentState === "active") void refresh(); }, POLL_MS);
    const app = AppState.addEventListener("change", (state) => { if (state === "active") void refresh(); });
    const channel = supabase.channel(`offers:${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "job_offers", filter: `driver_id=eq.${userId}` }, () => void refresh());
    void authorizeRealtime().then(() => channel.subscribe());
    return () => {
      clearInterval(poll);
      app.remove();
      void supabase.removeChannel(channel);
    };
  }, [allowed, refresh, userId]);

  useEffect(() => { if (offerId) success(); }, [offerId]);

  const accept = async () => {
    const jobId = await useOffers.getState().accept();
    if (!jobId) return;
    // The stop is on their route now. Load it before opening it.
    await useOps.getState().hydrate();
    const trip = useOffers.getState().trips.find((t) => t.jobId === jobId);
    if (trip) router.navigate(`/(drive)/stop/${trip.stopId}`);
    else router.navigate("/(drive)/manifest");
  };

  return <OfferSheet onAccept={() => void accept()} />;
}
