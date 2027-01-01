import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { success } from "@/lib/haptics";
import { supabase } from "@/lib/supabase";
import { ask, tell } from "@/staff/data/benefits";
import { isRow } from "@/staff/data/driverPay";

export const useUpdatesOn = create<{ on: boolean }>()(persist((): { on: boolean } => ({ on: false }), { name: "rapidual.order-updates", storage: createJSONStorage(() => AsyncStorage) }));
export const forgetUpdates = (): void => { useUpdatesOn.setState({ on: false }); };
export async function refreshUpdatesOn(): Promise<void> {
  try {
    const { data, error, status } = await supabase.rpc("order_updates");
    if (!error || status === 404) useUpdatesOn.setState({ on: !error && data === true });
  } catch {
    // No signal. Keep what we had.
  }
}

const KEYS = ["booked", "pickup_way", "picked_up", "at_washhq", "clean", "return_way", "delivered", "placed", "buying", "bought", "on_way"] as const;
export type StepKey = (typeof KEYS)[number];
export interface Step { key: StepKey; state: "done" | "now" | "next"; at: string | null }
export interface Line { ended: boolean; problem: boolean; /** We're waiting on their answer about a swap. */ asking: boolean; photo: boolean; steps: Step[] }
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
/** "off" when it isn't on for them. Null when it isn't an answer we understand. */
export function readLine(v: unknown): Line | "off" | null {
  if (!isRow(v) || typeof v.on !== "boolean") return null;
  if (!v.on) return "off";
  if (!Array.isArray(v.steps)) return null;
  const steps = v.steps.filter(isRow).flatMap((s): Step[] => { const key = KEYS.find((k) => k === s.key), state = (["done", "now", "next"] as const).find((x) => x === s.state); return key && state ? [{ key, state, at: text(s.at) }] : []; });
  // A step we don't know would leave a hole in the middle.
  return steps.length === v.steps.length ? { ended: v.ended === true, problem: v.problem === true, asking: v.asking === true, photo: v.photo === true, steps } : null;
}
export const LINE_MS = 10_000;
const place = (l: Line) => l.steps.filter((s) => s.state === "done").length + (l.steps.some((s) => s.state === "now") ? 1 : 0);
/** Looks every ten seconds while it's on screen and still moving, and right away when they come back. */
export function useTimeline(kind: "laundry" | "store", id: string): Line | null {
  const [line, setLine] = useState<Line | null>(null), was = useRef<number | null>(null);
  const look = useCallback(async () => {
    const found = await ask("order_timeline", readLine, { p_kind: kind, p_order: id });
    // Off, or a server without it. The screen shows what it always did.
    if (found === "off" || found === "old") { setLine(null); return; }
    if (!found) return;
    useUpdatesOn.setState({ on: true });
    // The phone taps once when a step lands while they're looking.
    if (was.current !== null && place(found) > was.current) success();
    was.current = place(found);
    setLine(found);
  }, [kind, id]);
  const over = line !== null && (line.ended || line.steps.every((s) => s.state === "done"));
  useEffect(() => {
    if (!id) return;
    void look();
    if (over) return;
    const every = setInterval(() => { if (AppState.currentState !== "background") void look(); }, LINE_MS);
    const back = AppState.addEventListener("change", (s) => { if (s === "active") void look(); });
    return () => { clearInterval(every); back.remove(); };
  }, [id, look, over]);
  return line;
}

// ── For Ops ────────────────────────────────────────────────
const STATES = ["seen", "sent", "muted", "no_phone", "failed", "waiting", "sending"] as const;
export type SentState = (typeof STATES)[number];
export interface Sent { key: string; milestone: string; order: string | null; title: string; body: string; at: string; name: string; phone: string | null; state: SentState; tries: number; error: string | null; nextAt: string | null; resent: number; canResend: boolean }
export interface UpdateLog { on: boolean; day: number; trouble: number; rows: Sent[] }
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
export const readLog = (v: unknown): UpdateLog | null => (isRow(v) && Array.isArray(v.rows) && isRow(v.counts) ? { on: v.on === true, day: num(v.counts.day), trouble: num(v.counts.trouble),
  rows: v.rows.filter(isRow).flatMap((r): Sent[] => { const key = text(r.key), at = text(r.at), state = STATES.find((s) => s === r.state), milestone = text(r.milestone); return key && at && state && milestone ? [{ key, at, state, milestone, order: text(r.order_id), title: text(r.title) ?? "", body: text(r.body) ?? "", name: text(r.name) ?? "Customer", phone: text(r.phone), tries: num(r.tries), error: text(r.error), nextAt: text(r.next_at), resent: num(r.resent), canResend: r.can_resend === true }] : []; }) } : null);
export const fetchLog = (only: "trouble" | "all", find: string) => ask("update_log", readLog, { p_only: only, p_find: find });
export const resend = (key: string) => tell("resend_update", { p_key: key });
