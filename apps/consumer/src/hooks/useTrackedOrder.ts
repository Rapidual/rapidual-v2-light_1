import { useEffect, useMemo, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  driverChannel,
  DRIVER_LOCATION_EVENT,
  type CustodyPhoto,
  type DriverLocationPayload,
  type Order,
  type OrderStage,
} from "@rapidual/shared";
import { authorizeRealtime } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Tracks an order from the driver location broadcast and order stage changes.
 * There is no client-side route polyline, and a driver position only comes from the driver.
 */
export function useTrackedOrder(initial: Order) {
  const [order, setOrder] = useState<Order>(initial);
  useEffect(() => {
    setOrder(initial);
  }, [initial]);
  const [live, setLive] = useState<DriverLocationPayload | null>(null);
  const path = useMemo(() => [] as { lat: number; lng: number }[], []);

  // Live driver location on the private route channel. A denied or timed-out
  // join leaves `live` null, so the screen says there is no live location. Do not retry
  // in a loop; the effect runs again only when the route changes.
  useEffect(() => {
    if (!order.routeId) return;
    let cancelled = false;
    let ch: RealtimeChannel | null = null;
    let logged = false;
    void (async () => {
      await authorizeRealtime();
      if (cancelled) return;
      ch = supabase
        .channel(driverChannel(order.routeId), { config: { private: true, broadcast: { self: false } } })
        .on("broadcast", { event: DRIVER_LOCATION_EVENT }, ({ payload }) => {
          setLive(payload as DriverLocationPayload);
        })
        .subscribe((status) => {
          if (logged || (status !== "CHANNEL_ERROR" && status !== "TIMED_OUT")) return;
          logged = true;
          console.warn("Route location channel closed; no live location to show.");
        });
      if (cancelled) {
        void supabase.removeChannel(ch);
        ch = null;
      }
    })();
    return () => {
      cancelled = true;
      if (ch) void supabase.removeChannel(ch);
    };
  }, [order.routeId]);

  // Order stage. A private channel does not receive postgres_changes once
  // public access is off, so the database publishes a private broadcast
  // (stage, updated_at, bag_count only). Table RLS still gates direct reads.
  // Subscribe refetches once, and a join error resubscribes once, so a
  // broadcast that landed before the join does not stick on the screen.
  useEffect(() => {
    if (!UUID.test(order.id)) return;
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    let retries = 0;
    const apply = (next: { stage?: OrderStage; updated_at?: string; bag_count?: number }) => {
      const stage = next.stage;
      const updatedAt = next.updated_at;
      if (!stage || !updatedAt) return;
      const bagCount = next.bag_count;
      setOrder((o) => ({
        ...o,
        stage,
        updatedAt,
        bagCount: typeof bagCount === "number" ? bagCount : o.bagCount,
      }));
    };
    const refetch = async () => {
      try {
        const { data, error } = await supabase
          .from("orders")
          .select("stage, updated_at, bag_count")
          .eq("id", order.id)
          .maybeSingle();
        if (cancelled || error || !data) return;
        const row = data as { stage?: OrderStage; updated_at?: string; bag_count?: number };
        apply(row);
      } catch {
        // The broadcast is the live path. A failed read leaves the last stage.
      }
    };
    const listen = () => {
      channel = supabase
        .channel(`order-${order.id}`, { config: { private: true } })
        .on("broadcast", { event: "UPDATE" }, ({ payload }) => {
          apply(payload as { stage?: OrderStage; updated_at?: string; bag_count?: number });
        })
        .subscribe((status) => {
          if (cancelled) return;
          if (status === "SUBSCRIBED") {
            void refetch();
            return;
          }
          if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT") && retries < 1) {
            retries += 1;
            const failed = channel;
            channel = null;
            if (failed) void supabase.removeChannel(failed);
            listen();
          }
        });
    };
    void (async () => {
      await authorizeRealtime();
      if (cancelled) return;
      listen();
      if (cancelled && channel) {
        void supabase.removeChannel(channel);
        channel = null;
      }
    })();
    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [order.id]);

  const driver = live ? { lat: live.lat, lng: live.lng } : null;
  const destination = driver;
  const etaMinutes = live ? live.etaMinutes : 0;
  const isLive = driver !== null;

  const addPhoto = (photo: CustodyPhoto) =>
    setOrder((o) => ({ ...o, photos: [...o.photos, photo] }));

  return { order, path, driver, destination, etaMinutes, isLive, addPhoto };
}
