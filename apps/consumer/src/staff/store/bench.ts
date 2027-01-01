import { useCallback } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { create } from "zustand";
import { currentUserId } from "@/lib/live";
import { supabase } from "@/lib/supabase";

export const PROBLEMS = [{ key: "stain", label: "Stain" }, { key: "damage", label: "Damage" }, { key: "missing_item", label: "Missing item" }, { key: "other", label: "Something else" }] as const;
export type Problem = (typeof PROBLEMS)[number]["key"];
export interface BenchFlag { id: string; kind: Problem; note: string | null; tag: string | null; resolved: boolean }
export interface BenchOrder {
  orderId: string; noScent: boolean; cold: boolean; hangDry: boolean; note: string | null;
  /** Null until every bag is clean. */
  readyAt: string | null;
  goesBack: string | null; driver: string | null; flags: BenchFlag[];
}

const row = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
function readOrder(value: unknown): BenchOrder[] {
  const r = row(value), orderId = text(r?.order_id);
  if (!r || !orderId) return [];
  const flags = (Array.isArray(r.flags) ? r.flags : []).flatMap((f): BenchFlag[] => {
    const one = row(f), id = text(one?.id);
    return one && id ? [{ id, kind: PROBLEMS.find((p) => p.key === one.kind)?.key ?? "other", note: text(one.note), tag: text(one.tag), resolved: one.resolved === true }] : [];
  });
  return [{ orderId, noScent: r.detergent === "scent_free", cold: r.water === "cold", hangDry: r.hang_dry === true, note: text(r.note), readyAt: text(r.ready_at), goesBack: text(r.goes_back), driver: text(r.driver), flags }];
}

/** How each order is washed, what's been flagged, and what's ready to go back. Empty until the server says it's on for this person. */
export const useBench = create<{ on: boolean; orders: BenchOrder[]; load: () => Promise<void>; forget: () => void }>((set) => ({
  on: false,
  orders: [],
  load: async () => {
    try {
      const { data, error, status } = await supabase.rpc("plant_board");
      // An older server doesn't have it, and that's off. No answer at all changes nothing.
      if (error) { if (status === 404) set({ on: false, orders: [] }); return; }
      const r = row(data);
      set({ on: r?.on === true, orders: Array.isArray(r?.orders) ? r.orders.flatMap(readOrder) : [] });
    } catch {
      // No signal. Keep what we had.
    }
  },
  forget: () => set({ on: false, orders: [] }),
}));
export const useBenchOrder = (orderId: string | null | undefined): BenchOrder | null => useBench((s) => (s.on && orderId ? s.orders.find((o) => o.orderId === orderId) ?? null : null));
/** Asks again on every visit, and as often as the screen says. */
export function useBenchRefresh(everyMs?: number): void {
  useFocusEffect(useCallback(() => {
    void useBench.getState().load();
    if (!everyMs) return;
    const every = setInterval(() => { if (AppState.currentState === "active") void useBench.getState().load(); }, everyMs);
    return () => clearInterval(every);
  }, [everyMs]));
}

/** Null when Ops has it. Otherwise, what to say. A photo that didn't upload stops it, so nobody thinks Ops can see one. */
export async function flagOrder(orderId: string, kind: Problem, note: string, photo: string | null): Promise<string | null> {
  try {
    let path: string | null = null;
    if (photo) {
      const uid = await currentUserId();
      if (!uid) return "Sign in again, then send it.";
      const bytes = await (await fetch(photo)).arrayBuffer();
      path = `${uid}/plant/${orderId}-${Date.now()}.jpg`;
      const { error } = await supabase.storage.from("custody-photos").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
      if (error) return "The photo didn't upload. Try again, or send it without one.";
    }
    const { error } = await supabase.rpc("flag_order", { p_order: orderId, p_kind: kind, p_note: note.trim() || null, p_photo: path });
    if (error) return error.hint === "said" ? error.message : "That didn't reach Ops. Try again.";
    await useBench.getState().load();
    return null;
  } catch {
    return "You're offline. Ops hasn't heard yet.";
  }
}
