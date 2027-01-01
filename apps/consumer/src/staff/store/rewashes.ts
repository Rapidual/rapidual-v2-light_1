import { create } from "zustand";
import { fetchRewashNotes, type RewashNote } from "@/data/care";

/** Rewashes in the building or coming in. */
export const useRewashes = create<{ notes: RewashNote[]; load: () => Promise<void> }>((set) => ({ notes: [], load: async () => set({ notes: await fetchRewashNotes() }) }));
export const isRewash = (orderId: string): boolean => useRewashes.getState().notes.some((n) => n.orderId === orderId);
