import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { supabase } from "@/lib/supabase";

export interface Plan { addressId: string; address: string; weekday: number; /** "8–11 AM", or null if we don't run that time anymore. */ time: string | null; bags: number; card: string; pausedUntil: string | null; /** What they agreed to, word for word, and when. */ agreedTo: string | null; agreedAt: string | null; /** A higher price, and the day it starts. */ rise: { cents: number; from: string } | null }
export interface Coming { day: string; startsAt: string; label: string; state: "planned" | "booked" | "skipped" | "failed"; problem: string | null }
export interface Autopilot { on: boolean; plan: Plan | null; next: Coming[] }
const OFF: Autopilot = { on: false, plan: null, next: [] };

/** Whether weekly pickups are open to them, kept so the menu is right before the server answers. */
export const useAutopilotOn = create<{ on: boolean; plan: Plan | null }>()(persist((): { on: boolean; plan: Plan | null } => ({ on: false, plan: null }), { name: "rapidual.autopilot", storage: createJSONStorage(() => AsyncStorage) }));
export const forgetAutopilot = (): void => { useAutopilotOn.setState({ on: false, plan: null }); };

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const STATES = ["planned", "booked", "skipped", "failed"] as const;
/** Null when it isn't an answer we understand. */
export function readAutopilot(v: unknown): Autopilot | null {
  if (!isRow(v) || typeof v.on !== "boolean") return null;
  if (!v.on) return OFF;
  const p = isRow(v.plan) ? v.plan : null, addressId = text(p?.address_id), card = text(p?.card);
  const plan = p && addressId && card && typeof p.weekday === "number" && typeof p.bags === "number" ? { addressId, address: text(p.address) ?? "", weekday: p.weekday, time: text(p.time), bags: p.bags, card, pausedUntil: text(p.paused_until), agreedTo: text(p.agreed_to), agreedAt: text(p.agreed_at), rise: typeof p.price_next === "number" && text(p.price_from) ? { cents: p.price_next, from: p.price_from as string } : null } : null;
  if (p && !plan) return null;
  const next = (Array.isArray(v.next) ? v.next : []).flatMap((n): Coming[] => {
    if (!isRow(n)) return [];
    const day = text(n.day), startsAt = text(n.starts_at), label = text(n.label), state = STATES.find((s) => s === n.state);
    return day && startsAt && label && state ? [{ day, startsAt, label, state, problem: text(n.problem) }] : [];
  });
  return { on: true, plan, next };
}
/** Undefined when it didn't load. A server without it is off. */
export async function fetchAutopilot(): Promise<Autopilot | undefined> {
  try {
    const { data, error, status } = await supabase.rpc("my_autopilot");
    const found = error ? (status === 404 ? OFF : null) : readAutopilot(data);
    if (!found) return undefined;
    useAutopilotOn.setState({ on: found.on, plan: found.plan });
    return found;
  } catch {
    return undefined;
  }
}

/** Null when it saved. Otherwise, what to say. */
async function change(name: string, args: Row = {}): Promise<string | null> {
  try {
    const { error } = await supabase.rpc(name, args);
    return !error ? null : error.hint === "said" ? error.message : "That didn't save. Try again.";
  } catch {
    return "You're offline. Nothing changed.";
  }
}
export const savePlan = (p: { addressId: string; startsAt: string; bags: number; card: string; agreedTo: string; consent: boolean }) => change("save_autopilot", { p_address: p.addressId, p_starts_at: p.startsAt, p_bags: p.bags, p_card: p.card, p_agreed_to: p.agreedTo, p_consent: p.consent });
export const pausePlan = (weeks: number | null) => change("pause_autopilot", { p_weeks: weeks });
/** What still comes, if a driver already has one. */
export async function stopPlan(): Promise<{ problem: string } | { still: string | null }> {
  try {
    const { data, error } = await supabase.rpc("stop_autopilot");
    return error ? { problem: "That didn't go through. Try again, or call us and we'll stop it." } : { still: isRow(data) ? text(data.still) : null };
  } catch {
    return { problem: "You're offline. Try again, or call us and we'll stop it." };
  }
}
export const skipWeek = (day: string, skip: boolean) => change("skip_autopilot", { p_day: day, p_skip: skip });
