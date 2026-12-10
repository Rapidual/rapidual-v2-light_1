import { useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { displayBagTags, fetchBagTags, type BagTag } from "@/lib/bags";
import { authorizeRealtime } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Bag QR tags. Live rows update when WashHQ or the driver moves custody. */
export function useBagTags(orderId: string, fallbackCount: number): BagTag[] {
  const [tags, setTags] = useState<BagTag[]>(() => displayBagTags(orderId, fallbackCount));

  useEffect(() => {
    let cancelled = false;
    setTags(displayBagTags(orderId, fallbackCount));
    void fetchBagTags(orderId).then((rows) => {
      if (!cancelled && rows && rows.length > 0) setTags(rows);
    });
    if (!UUID.test(orderId)) return () => { cancelled = true; };

    let channel: RealtimeChannel | null = null;
    void (async () => {
      await authorizeRealtime();
      if (cancelled) return;
      channel = supabase
        .channel(`bags-${orderId}`, { config: { private: true } })
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "bags", filter: `order_id=eq.${orderId}` },
          () => {
            void fetchBagTags(orderId).then((rows) => {
              if (rows && rows.length > 0) setTags(rows);
            });
          },
        )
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
  }, [orderId, fallbackCount]);

  return tags;
}
