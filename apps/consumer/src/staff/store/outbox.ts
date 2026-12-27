import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { sendAction } from "@/staff/data/stopActions";
import { nextToSend, type QueuedAction, type StopAction } from "@/staff/lib/outbox";
import { dropPhoto } from "@/staff/lib/photos";

/** After this many server errors in a row, set that stop aside so the others can go. It's never thrown away. */
export const MAX_BUSY = 20;

/** Something saved on the phone that the server then said no to. */
export interface Refusal { stopId: string; userId: string; name: string; message: string; /** Only the photo. The stop itself is fine. */ photo?: boolean }

interface OutboxState {
  items: QueuedAction[];
  refusals: Refusal[];
  sending: boolean;
  /** Keeps it on the phone, behind anything already waiting. */
  add: (userId: string, name: string, action: StopAction) => void;
  /** Sends in order and stops at the first one that can't go. Returns what the server took. */
  flush: (userId: string) => Promise<StopAction[]>;
  dismiss: (stopId: string) => void;
  /** Tries what was set aside again, from the top. */
  release: (userId: string) => void;
}

let running: Promise<StopAction[]> | null = null;
let serial = 0;

export const useOutbox = create<OutboxState>()(persist((set, get) => {
  const drain = async (userId: string): Promise<StopAction[]> => {
    const sent: StopAction[] = [];
    set({ sending: true });
    try {
      for (;;) {
        // Read each time. The driver can add more while this runs.
        const next = nextToSend(get().items, userId);
        if (!next) return sent;
        const answer = await sendAction(userId, next);
        if (answer.result === "sent") {
          sent.push(next);
          set((s) => ({ items: s.items.filter((i) => i.id !== next.id) }));
          if (next.type === "photo") dropPhoto(next.uri);
          continue;
        }
        const tries = next.tries + (answer.result === "no_signal" && answer.busy ? 1 : 0);
        if (answer.result === "no_signal" && tries < MAX_BUSY) {
          if (tries !== next.tries) set((s) => ({ items: s.items.map((i) => (i.id === next.id ? { ...i, tries } : i)) }));
          return sent;
        }
        if (answer.result === "no_signal") {
          set((s) => ({ items: s.items.map((i) => (i.id === next.id ? { ...i, tries, held: true } : i)) }));
          continue;
        }
        // Nothing waits on a photo. Losing one must not lose the delivery it was of.
        const gone = (i: QueuedAction) => (next.type === "photo" ? i.id === next.id : i.userId === userId && i.stopId === next.stopId);
        for (const i of get().items) if (gone(i) && i.type === "photo") dropPhoto(i.uri);
        // What came after a step at that stop depended on it. Every other stop still goes.
        set((s) => ({
          items: s.items.filter((i) => !gone(i)),
          refusals: [...s.refusals.filter((r) => r.stopId !== next.stopId), { stopId: next.stopId, userId, name: next.name, message: answer.message, photo: next.type === "photo" }],
        }));
      }
    } finally {
      set({ sending: false });
    }
  };
  return {
    items: [],
    refusals: [],
    sending: false,
    add: (userId, name, action) => set((s) => ({
      items: [...s.items, { ...action, id: `${Date.now()}-${serial++}`, userId, name, tries: 0 }],
    })),
    flush: (userId) => {
      running ??= drain(userId).finally(() => { running = null; });
      return running;
    },
    release: (userId) => set((s) => ({ items: s.items.map((i) => (i.userId === userId && i.held ? { ...i, held: false, tries: 0 } : i)) })),
    dismiss: (stopId) => set((s) => ({ refusals: s.refusals.filter((r) => r.stopId !== stopId) })),
  };
}, {
  name: "rapidual.outbox",
  storage: createJSONStorage(() => AsyncStorage),
  partialize: (s) => ({ items: s.items, refusals: s.refusals }),
}));

/** Resolves once what an earlier run left on the phone has been read. */
export const outboxReady = (): Promise<void> =>
  useOutbox.persist.hasHydrated() ? Promise.resolve() : new Promise((done) => {
    const stop = useOutbox.persist.onFinishHydration(() => { stop(); done(); });
    // Storage that can't be read must not stop today's work.
    setTimeout(done, 2000);
  });
