import { useCallback } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { create } from "zustand";
import { supabase } from "@/lib/supabase";
import { OFFLINE, saidWhy } from "@/lib/saidWhy";

export interface MissingBag {
  id: string;
  /** Null when the order was canceled because its only bag was lost. */
  orderId: string | null;
  bagId: string; tag: string; seq: number; of: number;
  /** What they'd already paid for. Null when nothing was charged. */
  paidBags: number | null;
  note: string | null;
  /** The only bag, so the order waits for it. */
  held: boolean;
  /** Found after the others went back. It still has to get to them. */
  late: boolean;
  at: string; name: string | null; phone: string | null;
}

const NO_SIGNAL = "No signal, so that didn't save. Try again when you have some.";
const row = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const whole = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : null);

export function readMissing(v: unknown): MissingBag[] {
  return (Array.isArray(v) ? v : []).flatMap((one): MissingBag[] => {
    const r = row(one), id = text(r?.id), bagId = text(r?.bag_id), tag = text(r?.tag), at = text(r?.at), seq = whole(r?.seq), of = whole(r?.of);
    return r && id && bagId && tag && at && seq !== null && of !== null
      ? [{ id, bagId, tag, at, seq, of, orderId: text(r.order_id), paidBags: whole(r.paid_bags), note: text(r.note), held: r.held === true, late: r.late === true, name: text(r.name), phone: text(r.phone) }] : [];
  });
}

/** Bags WashHQ is looking for. `on` is false until a server that knows about them answers. */
export const useMissing = create<{ on: boolean; bags: MissingBag[]; load: () => Promise<void>; forget: () => void }>((set) => ({
  on: false,
  bags: [],
  load: async () => {
    try {
      const { data, error, status } = await supabase.rpc("missing_bags_list");
      // An older server doesn't have it. No answer at all changes nothing.
      if (error) { if (status === 404) set({ on: false, bags: [] }); return; }
      set({ on: true, bags: readMissing(data) });
    } catch {
      // No signal. Keep what we had.
    }
  },
  forget: () => set({ on: false, bags: [] }),
}));

export function useMissingRefresh(everyMs?: number): void {
  useFocusEffect(useCallback(() => {
    void useMissing.getState().load();
    if (!everyMs) return;
    const every = setInterval(() => { if (AppState.currentState === "active") void useMissing.getState().load(); }, everyMs);
    return () => clearInterval(every);
  }, [everyMs]));
}

/** Null when it's saved. Otherwise, what to say. */
async function ask(fn: string, args: Record<string, unknown>): Promise<string | null> {
  try {
    const { error } = await supabase.rpc(fn, args);
    if (error) { const why = saidWhy(error); return why === OFFLINE ? NO_SIGNAL : why; }
    await useMissing.getState().load();
    return null;
  } catch {
    return NO_SIGNAL;
  }
}
export const reportMissing = (bagId: string, note: string): Promise<string | null> => ask("report_missing_bag", { p_bag: bagId, p_note: note.trim() || null });
export const closeMissing = (id: string, found: boolean): Promise<string | null> => ask("close_missing_bag", { p_id: id, p_found: found });
export const missingReturned = (id: string): Promise<string | null> => ask("missing_bag_returned", { p_id: id });
/** A tag that's on no order may be one we were looking for. */
export async function scanMissing(tag: string): Promise<{ late: boolean } | null> {
  const { data, error } = await supabase.rpc("scan_missing_bag", { p_tag: tag });
  const r = error ? null : row(data);
  if (!r) return null;
  await useMissing.getState().load();
  return { late: r.late === true };
}
export const foundWords = (found: { late: boolean }): string => (found.late ? "That's a missing bag. Its order already went back, so wash it and keep it here." : "That's a missing bag. It's back on its order.");
