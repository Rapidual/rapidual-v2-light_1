import { create } from "zustand";
import { fetchInbox, markInboxRead } from "@/data/repo";

export interface Notif {
  id: string;
  title: string;
  body: string;
  at: string;
  icon: string;
  read: boolean;
}

const timeago = (iso: string) => {
  const d = new Date(iso), now = Date.now(), mins = Math.round((now - d.getTime()) / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m ago`;
  if (mins < 60 * 24) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString(undefined, { weekday: "short" });
};

interface NotifState {
  items: Notif[];
  /** Only "ready" means an empty list is a real empty inbox. */
  status: "loading" | "ready" | "error";
  live: boolean;
  hydrate: () => Promise<void>;
  markAllRead: () => void;
  reset: () => void;
}

let generation = 0;

export const useNotifications = create<NotifState>((set, get) => ({
  items: [],
  status: "loading",
  live: false,
  hydrate: async () => {
    const mine = generation;
    if (get().status === "error") set({ status: "loading" });
    let rows: Awaited<ReturnType<typeof fetchInbox>> = null;
    try {
      rows = await fetchInbox();
    } catch {
      rows = null;
    }
    if (mine !== generation) return;
    if (rows) {
      set({
        live: true,
        status: "ready",
        items: rows.map((r) => ({ id: r.id, title: r.title, body: r.body, icon: r.icon, read: r.read, at: timeago(r.created_at) })),
      });
    } else if (!get().live) set({ status: "error" });
  },
  markAllRead: () => {
    set((s) => ({ items: s.items.map((n) => ({ ...n, read: true })) }));
    void markInboxRead();
  },
  reset: () => {
    generation += 1;
    set({ items: [], status: "loading", live: false });
  },
}));
