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
import { supabase } from "@/lib/supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Tracks an order from the driver location broadcast and order stage changes.
 * There is no client-side route polyline and no simulated driver position.
 */
export function useTrackedOrder(initial: Order) {
  const [order, setOrder] = useState<Order>(initial);
  useEffect(() => {
    setOrder(initial);
  }, [initial]);
  const [live, setLive] = useState<DriverLocationPayload | null>(null);
  const path = useMemo(() => [] as { lat: number; lng: number }[], []);

  // Live driver location over the route broadcast channel.
  useEffect(() => {
    if (!order.routeId) return;
    const ch: RealtimeChannel = supabase
      .channel(driverChannel(order.routeId), { config: { broadcast: { self: false } } })
      .on("broadcast", { event: DRIVER_LOCATION_EVENT }, ({ payload }) => {
        setLive(payload as DriverLocationPayload);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [order.routeId]);

  // Realtime stage updates (persisted orders only).
  useEffect(() => {
    if (!UUID.test(order.id)) return;
    const channel = supabase
      .channel(`order-${order.id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "orders", filter: `id=eq.${order.id}` },
        (payload) => {
          const next = payload.new as { stage: OrderStage; updated_at: string; bag_count?: number };
          setOrder((o) => ({
            ...o,
            stage: next.stage,
            updatedAt: next.updated_at,
            bagCount: typeof next.bag_count === "number" ? next.bag_count : o.bagCount,
          }));
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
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
