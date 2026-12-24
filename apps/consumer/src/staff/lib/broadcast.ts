import { useEffect, useRef } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { driverChannel, DRIVER_LOCATION_EVENT, type DriverLocationPayload } from "@rapidual/shared";
import { authorizeRealtime } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";

/**
 * Publishes the driver's live location on each route's private broadcast
 * channel. Only the assigned driver can send. Customers on that route subscribe
 * from the tracking screen. A null payload sends nothing.
 */
export function useDriverBroadcast(routeIds: readonly string[], payload: DriverLocationPayload | null) {
  const key = routeIds.join("\n");
  const channelsRef = useRef<RealtimeChannel[]>([]);
  const subscribedRef = useRef<Set<RealtimeChannel>>(new Set());
  const payloadRef = useRef(payload);
  useEffect(() => {
    payloadRef.current = payload;
  }, [payload]);

  useEffect(() => {
    const ids = key ? key.split("\n") : [];
    if (ids.length === 0) return;
    let cancelled = false;
    const channels: RealtimeChannel[] = [];

    void (async () => {
      await authorizeRealtime();
      if (cancelled) return;
      for (const routeId of ids) {
        const ch = supabase.channel(driverChannel(routeId), {
          config: { private: true, broadcast: { self: false } },
        });
        channels.push(ch);
        ch.subscribe((status) => {
          if (cancelled || status !== "SUBSCRIBED") {
            subscribedRef.current.delete(ch);
            return;
          }
          subscribedRef.current.add(ch);
          const latest = payloadRef.current;
          if (latest) void ch.send({ type: "broadcast", event: DRIVER_LOCATION_EVENT, payload: latest });
        });
      }
      if (cancelled) {
        for (const ch of channels) void supabase.removeChannel(ch);
        return;
      }
      channelsRef.current = channels;
    })();

    return () => {
      cancelled = true;
      subscribedRef.current.clear();
      for (const ch of channels) void supabase.removeChannel(ch);
      channelsRef.current = [];
    };
  }, [key]);

  useEffect(() => {
    const latest = payloadRef.current;
    if (!latest) return;
    for (const ch of channelsRef.current) {
      if (!subscribedRef.current.has(ch)) continue;
      void ch.send({ type: "broadcast", event: DRIVER_LOCATION_EVENT, payload: latest });
    }
  }, [payload?.lat, payload?.lng, payload?.etaMinutes, payload?.nextOrderId]);
}
