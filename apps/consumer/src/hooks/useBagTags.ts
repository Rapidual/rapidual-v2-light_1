import { useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { fetchBagTags, type BagTag } from "@/lib/bags";
import { authorizeRealtime } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BagTagsState = { status: "loading" | "ready" | "error"; tags: BagTag[]; refresh: () => void };

/**
 * Bag QR tags from the `bags` rows. They update when WashHQ or the driver moves
 * custody. A tag is only shown once the server issued it, because a driver
 * scans it.
 */
export function useBagTags(orderId: string): BagTagsState {
  const [tags, setTags] = useState<BagTag[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setTags(null);
    setFailed(false);
    const take = (rows: BagTag[] | null) => {
      if (cancelled) return;
      if (rows) setTags(rows);
      setFailed(rows === null);
    };
    void fetchBagTags(orderId).then(take);
    if (!UUID.test(orderId)) return () => { cancelled = true; };

    let channel: RealtimeChannel | null = null;
    let retries = 0;
    const pull = () => {
      void fetchBagTags(orderId).then(take);
    };
    const listen = () => {
      // Private channels do not receive postgres_changes when public access is
      // off. A trigger broadcasts { order_id } and this hook refetches the tags.
      channel = supabase
        .channel(`bags-${orderId}`, { config: { private: true } })
        .on("broadcast", { event: "change" }, () => {
          pull();
        })
        .subscribe((status) => {
          if (cancelled) return;
          if (status === "SUBSCRIBED") {
            pull();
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
  }, [orderId, attempt]);

  return {
    // A failed refresh keeps the tags already on screen.
    status: tags ? "ready" : failed ? "error" : "loading",
    tags: tags ?? [],
    refresh: () => setAttempt((n) => n + 1),
  };
}
