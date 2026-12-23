import { useEffect, useMemo, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  driverChannel,
  DRIVER_LOCATION_EVENT,
  type CustodyPhoto,
  type DriverLocationPayload,
  type Order,
} from "@rapidual/shared";
import { watchOrder, type OrderChange } from "@/lib/orderChannel";
import { authorizeRealtime } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";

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

  // Order stage. The broadcast carries stage, updated_at and bag_count only.
  // Joining reads the row once, so a change that landed before the join still shows.
  useEffect(() => {
    let cancelled = false;
    const apply = (next: OrderChange) => {
      const stage = next.stage;
      const updatedAt = next.updated_at;
      if (cancelled || !stage || !updatedAt) return;
      setOrder((o) => ({ ...o, stage, updatedAt, bagCount: typeof next.bag_count === "number" ? next.bag_count : o.bagCount }));
    };
    const refetch = async () => {
      try {
        const { data, error } = await supabase
          .from("orders")
          .select("stage, updated_at, bag_count")
          .eq("id", order.id)
          .maybeSingle();
        if (!error && data) apply(data as OrderChange);
      } catch {
        // The broadcast is the live path. A failed read leaves the last stage.
      }
    };
    const stop = watchOrder(order.id, (change) => {
      if (change) apply(change);
      else void refetch();
    });
    return () => {
      cancelled = true;
      stop();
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
