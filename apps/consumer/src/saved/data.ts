import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useState } from "react";
import { useFocusEffect } from "expo-router";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { keep } from "@/lib/lastSeen";
import { currentUserId } from "@/lib/live";
import { supabase } from "@/lib/supabase";
import { fetchItemsById, type Item } from "@/sameday/data";

/** What we remember for people who come back. All of it is off until the server says on. */
const useFlag = create<{ on: boolean; at: number }>()(persist((): { on: boolean; at: number } => ({ on: false, at: 0 }), { name: "rapidual.saved-details", storage: createJSONStorage(() => AsyncStorage), partialize: ({ on }) => ({ on, at: 0 }) }));
let asking = false;
export async function refreshSaved(): Promise<void> {
  if (asking || Date.now() - useFlag.getState().at < 60_000) return;
  asking = true;
  try {
    const { data, error, status } = await supabase.rpc("saved_details");
    // An older server doesn't have it, and that's off. No answer at all changes nothing.
    if (!error || status === 404) useFlag.setState({ on: !error && data === true, at: Date.now() });
  } catch {
    // No signal. Keep what we had.
  } finally {
    asking = false;
  }
}
export function useSavedOn(): boolean {
  useEffect(() => { void refreshSaved(); }, []);
  return useFlag((s) => s.on);
}
export const forgetSaved = (): void => { useFlag.setState({ on: false, at: 0 }); useItems.setState({ ids: null }); };

// ── Each address's own details ──
export type Entry = "gate" | "guard" | "valet" | "doorman" | "concierge";
export interface Details {
  entry: Entry | null; gateCode: string; handoff: "door" | "doorman" | "hand"; spot: string; note: string;
  detergent: "standard" | "scent_free" | "hypoallergenic"; water: "cold" | "warm" | "hot"; hangDry: boolean; delicates: boolean;
}
export const PLAIN: Details = { entry: null, gateCode: "", handoff: "door", spot: "", note: "", detergent: "standard", water: "warm", hangDry: false, delicates: false };
export const ENTRY: readonly { key: Entry | "none"; label: string }[] = [{ key: "none", label: "Walk right up" }, { key: "gate", label: "Gate" }, { key: "guard", label: "Guard gate" }, { key: "valet", label: "Valet" }, { key: "doorman", label: "Doorman" }, { key: "concierge", label: "Concierge" }];
export const HANDOFF: readonly { key: Details["handoff"]; title: string }[] = [{ key: "door", title: "Leave it at my door" }, { key: "doorman", title: "Leave it with the doorman" }, { key: "hand", title: "Hand it to me" }];
export const DETERGENT: readonly { key: Details["detergent"]; label: string }[] = [{ key: "standard", label: "Regular" }, { key: "scent_free", label: "No scent" }, { key: "hypoallergenic", label: "Hypoallergenic" }];
export const WATER: readonly { key: Details["water"]; label: string }[] = [{ key: "cold", label: "Cold" }, { key: "warm", label: "Warm" }, { key: "hot", label: "Hot" }];
const one = <T extends string>(list: readonly { key: T }[], v: unknown): T | undefined => list.find((x) => x.key === v)?.key;
const words = (v: unknown): string => (typeof v === "string" ? v : "");
export function readDetails(r: Record<string, unknown>): Details {
  const entry = one(ENTRY, r.entry);
  return { entry: entry && entry !== "none" ? entry : null, gateCode: words(r.gate_code), handoff: one(HANDOFF, r.handoff) ?? "door", spot: words(r.spot), note: words(r.note), detergent: one(DETERGENT, r.detergent) ?? "standard", water: one(WATER, r.water) ?? "warm", hangDry: r.hang_dry === true, delicates: r.delicates === true };
}
/** One address's, or null when nothing's saved. Undefined when it didn't load. */
export async function fetchDetails(addressId: string): Promise<Details | null | undefined> {
  try {
    const { data, error, status } = await supabase.from("delivery_profiles").select("*").eq("address_id", addressId).setHeader(...keep).maybeSingle();
    if (error) return status === 404 ? null : undefined;
    return data ? readDetails(data as Record<string, unknown>) : null;
  } catch {
    return undefined;
  }
}
/** Null when it saved. Otherwise, what to tell them. */
export async function saveDetails(addressId: string, d: Details): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("save_delivery_profile", { p_address: addressId, p_details: { entry: d.entry, gate_code: d.gateCode, handoff: d.handoff, spot: d.spot, note: d.note, detergent: d.detergent, water: d.water, hang_dry: d.hangDry, delicates: d.delicates } });
    return !error ? null : error.hint === "said" ? error.message : "That didn't save. Try again.";
  } catch {
    return "You're offline. That wasn't saved.";
  }
}
/** Again on every visit, so a change made a moment ago shows. Null until it's known, and when it's off. */
export function useDetails(addressId: string | null): Details | null {
  const on = useSavedOn();
  const [held, setHeld] = useState<{ id: string; value: Details | null } | null>(null);
  useFocusEffect(useCallback(() => {
    if (!on || !addressId) return;
    let current = true;
    void fetchDetails(addressId).then((value) => { if (current && value !== undefined) setHeld({ id: addressId, value }); });
    return () => { current = false; };
  }, [on, addressId]));
  return on && held?.id === addressId ? held.value : null;
}
const label = <T extends string>(list: readonly { key: T; label: string }[], key: T): string => list.find((x) => x.key === key)?.label ?? "";
/** "Guard gate, code 1234. By the side door" */
export function doorLine(d: Details): string {
  const at = [d.entry ? label(ENTRY, d.entry) : null, d.gateCode ? `code ${d.gateCode}` : null].filter(Boolean).join(", ");
  const said = [at, d.handoff === "door" ? null : HANDOFF.find((h) => h.key === d.handoff)?.title, d.spot, d.note].filter(Boolean).join(". ");
  return said ? said.charAt(0).toUpperCase() + said.slice(1) : "";
}
/** "No scent, cold wash, hang dry", or nothing when it's all the usual. */
export function careLine(d: Details): string {
  const said = [d.detergent === "standard" ? null : label(DETERGENT, d.detergent), d.water === "warm" ? null : `${d.water} wash`, d.hangDry ? "hang dry" : null, d.delicates ? "delicates apart" : null].filter(Boolean).join(", ");
  return said ? said.charAt(0).toUpperCase() + said.slice(1) : "";
}
/** For a store order, which keeps the gate code and how to hand it over by themselves. */
export const doorNote = (d: Details): string => [d.entry && d.entry !== "gate" ? label(ENTRY, d.entry) : null, d.spot, d.note].filter(Boolean).join(". ").slice(0, 300);

/** Where an earlier pickup went, to book the same one again. Null when it isn't known. */
export async function addressOf(orderId: string): Promise<string | null> {
  try {
    const uid = await currentUserId();
    if (!uid) return null;
    const { data } = await supabase.from("orders").select("address_id").eq("user_id", uid).eq("id", orderId).maybeSingle();
    return typeof data?.address_id === "string" ? data.address_id : null;
  } catch {
    return null;
  }
}

// ── Items they saved ──
const useItems = create<{ ids: string[] | null }>(() => ({ ids: null }));
export async function loadSavedItems(): Promise<void> {
  try {
    const { data, error } = await supabase.from("saved_items").select("item_id").order("created_at", { ascending: false }).limit(200);
    if (!error) useItems.setState({ ids: (data ?? []).flatMap((r) => (typeof r.item_id === "string" ? [r.item_id] : [])) });
  } catch {
    // Keep what we had.
  }
}
export function useIsSaved(itemId: string): boolean {
  const on = useSavedOn(), known = useItems((s) => s.ids !== null);
  useEffect(() => { if (on && !known) void loadSavedItems(); }, [on, known]);
  return useItems((s) => s.ids?.includes(itemId) ?? false);
}
/** The heart fills right away, and goes back if the server says no. */
export async function saveItem(itemId: string, on: boolean): Promise<string | null> {
  const was = useItems.getState().ids ?? [];
  useItems.setState({ ids: on ? [itemId, ...was.filter((i) => i !== itemId)] : was.filter((i) => i !== itemId) });
  let problem: string | null = "You're offline. That wasn't saved.";
  try {
    const { error } = await supabase.rpc("save_item", { p_item: itemId, p_on: on });
    problem = !error ? null : error.hint === "said" ? error.message : "That didn't save. Try again.";
  } catch {
    // Said below.
  }
  if (problem) useItems.setState({ ids: was });
  return problem;
}
/** What they saved that's for sale now, newest first. */
export function useSavedItems(): Item[] {
  const on = useSavedOn(), ids = useItems((s) => s.ids), key = ids?.join() ?? "";
  const [items, setItems] = useState<Item[]>([]);
  useFocusEffect(useCallback(() => { if (on) void loadSavedItems(); }, [on]));
  useEffect(() => {
    if (!key) return;
    let current = true;
    const wanted = key.split(",");
    void fetchItemsById(wanted).then((found) => { if (current && found) setItems(wanted.flatMap((id) => found.find((i) => i.id === id) ?? [])); });
    return () => { current = false; };
  }, [key]);
  return on && key ? items.filter((i) => ids?.includes(i.id)) : [];
}

// ── A store order: how it went, and what went wrong ──
/** The stars they gave it already. Null for none. */
export async function fetchStoreStars(id: string): Promise<number | null> {
  try {
    const uid = await currentUserId();
    if (!uid) return null;
    const { data } = await supabase.from("shop_orders").select("rating").eq("user_id", uid).eq("id", id).maybeSingle();
    return typeof data?.rating === "number" ? data.rating : null;
  } catch {
    return null;
  }
}
export async function rateStoreOrder(id: string, stars: number): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("rate_shop_order", { p_order: id, p_stars: stars });
    return !error ? null : error.hint === "said" ? error.message : "That didn't save. Try again.";
  } catch {
    return "You're offline. That wasn't saved.";
  }
}
export const STORE_ISSUE = [{ key: "missing", title: "Something's missing" }, { key: "wrong_item", title: "It's the wrong thing" }, { key: "damage", title: "It's damaged" }, { key: "late", title: "It came late" }, { key: "other", title: "Something else" }] as const;
export type StoreIssue = (typeof STORE_ISSUE)[number]["key"];
export async function reportStoreOrder(id: string, r: { issue: StoreIssue; details: string; photo: string | null; items: readonly string[] }): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("report_shop_order", { p_order: id, p_issue: r.issue, p_details: r.details, p_photo: r.photo, p_items: [...r.items] });
    return !error ? null : error.hint === "said" ? error.message : "Your report wasn't sent. Try again.";
  } catch {
    return "You're offline. Your report wasn't sent.";
  }
}
