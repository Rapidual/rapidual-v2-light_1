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
import { OC_ROUTES } from "@/mock/routes";
import { pointAlongPath } from "@/components/map/geo";
import { authorizeRealtime } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Tracks an order. Prefers a **live** driver position broadcast by the driver
 * app over the route channel; falls back to a local simulation so the map is
 * alive even when no driver is online. Also subscribes to order stage changes.
 */
export function useTrackedOrder(initial: Order) {
  const [order, setOrder] = useState<Order>(initial);
  useEffect(() => {
    setOrder(initial);
  }, [initial]);
  const [t, setT] = useState(0.18);
  const [live, setLive] = useState<DriverLocationPayload | null>(null);

  const route = OC_ROUTES.find((r) => r.id === order.routeId);
  const path = useMemo(() => route?.path ?? [], [route]);

  // Local driver-motion simulation (fallback).
  useEffect(() => {
    const id = setInterval(() => {
      setT((prev) => (prev >= 0.97 ? 0.97 : Number((prev + 0.015).toFixed(3))));
    }, 1200);
    return () => clearInterval(id);
  }, []);

  // Live driver location on the private route channel. A denied or timed-out
  // join leaves `live` null, so the map keeps the simulated van. Do not retry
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
          console.warn("Route location channel closed; showing the simulated van.");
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
  useEffect(() => {
    if (!UUID.test(order.id)) return;
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    void (async () => {
      await authorizeRealtime();
      if (cancelled) return;
      channel = supabase
        .channel(`order-${order.id}`, { config: { private: true } })
        .on("broadcast", { event: "UPDATE" }, ({ payload }) => {
          const next = payload as { stage?: OrderStage; updated_at?: string; bag_count?: number };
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
        })
        .subscribe();
      if (cancelled) {
        void supabase.removeChannel(channel);
        channel = null;
      }
    })();
    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [order.id]);

  const isLive = live !== null;
  const driver = isLive ? { lat: live.lat, lng: live.lng } : pointAlongPath(path, t);
  const destination = path[path.length - 1] ?? driver;
  const etaMinutes = isLive ? live.etaMinutes : Math.max(0, Math.round((1 - t) * 26));

  const addPhoto = (photo: CustodyPhoto) =>
    setOrder((o) => ({ ...o, photos: [...o.photos, photo] }));

  return { order, path, driver, destination, etaMinutes, isLive, addPhoto };
}
