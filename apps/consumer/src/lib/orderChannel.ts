import type { RealtimeChannel } from "@supabase/supabase-js";
import type { OrderStage } from "@rapidual/shared";
import { authorizeRealtime } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the database broadcasts when an order row changes. It holds no money. */
export interface OrderChange { stage?: OrderStage; updated_at?: string; bag_count?: number }

/** `change` is null when the channel has just joined, so the caller reads the row once. */
type Listener = (change: OrderChange | null) => void;

interface Shared { listeners: Set<Listener>; channel: RealtimeChannel | null; joined: boolean; closed: boolean; retries: number }

/** One channel per order. Home stays mounted under Track, and a topic can only be joined once. */
const open = new Map<string, Shared>();

function join(id: string, shared: Shared): void {
  const channel = supabase
    .channel(`order-${id}`, { config: { private: true } })
    .on("broadcast", { event: "UPDATE" }, ({ payload }) => {
      for (const listener of [...shared.listeners]) listener(payload as OrderChange);
    });
  shared.channel = channel;
  channel.subscribe((status) => {
    if (shared.closed) return;
    if (status === "SUBSCRIBED") {
      shared.joined = true;
      for (const listener of [...shared.listeners]) listener(null);
      return;
    }
    if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT") && shared.retries < 1) {
      shared.retries += 1;
      shared.joined = false;
      const failed = shared.channel;
      shared.channel = null;
      if (failed) void supabase.removeChannel(failed);
      join(id, shared);
    }
  });
}

/**
 * Calls back when the order changes on the server. The channel is private: a
 * private channel gets no postgres_changes once public access is off, so a
 * trigger broadcasts instead. Returns the unsubscribe function.
 */
export function watchOrder(id: string, listener: Listener): () => void {
  if (!UUID.test(id)) return () => {};
  let shared = open.get(id);
  if (shared) {
    shared.listeners.add(listener);
    if (shared.joined) listener(null);
  } else {
    const created: Shared = { listeners: new Set([listener]), channel: null, joined: false, closed: false, retries: 0 };
    shared = created;
    open.set(id, created);
    void authorizeRealtime().then(() => {
      if (!created.closed) join(id, created);
    });
  }
  const mine = shared;
  return () => {
    mine.listeners.delete(listener);
    if (mine.listeners.size > 0 || mine.closed) return;
    mine.closed = true;
    if (open.get(id) === mine) open.delete(id);
    if (mine.channel) void supabase.removeChannel(mine.channel);
  };
}
