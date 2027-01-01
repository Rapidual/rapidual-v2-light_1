import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { create } from "zustand";
import { supabase } from "@/lib/supabase";
import { useShop } from "@/sameday/useSameDay";

/** The laundry trip a store order can ride along with. */
export interface AddOnOffer { orderId: string; date: string; pickup: boolean; feeCents: number; ready: boolean }
interface AddOn { on: boolean; push: boolean; offer: AddOnOffer | null }
const OFF: AddOn = { on: false, push: false, offer: null };
const useStore = create<AddOn>(() => OFF);
export const forgetAddOn = (): void => useStore.setState(OFF);

export function readAddOn(value: unknown): AddOn {
  const r = (value ?? {}) as Record<string, unknown>, o = (r.offer ?? {}) as Record<string, unknown>;
  const offer = typeof o.order_id === "string" && typeof o.date === "string" && typeof o.fee_cents === "number" ? { orderId: o.order_id, date: o.date, pickup: o.kind === "laundry_pickup", feeCents: o.fee_cents, ready: o.ready === true } : null;
  return { on: r.on === true, push: r.push === true, offer };
}
export async function refreshAddOn(): Promise<void> {
  try {
    const { data, error, status } = await supabase.rpc("my_add_on");
    // An older server doesn't have it, and that's off. No answer at all changes nothing.
    if (!error || status === 404) useStore.setState(error ? OFF : readAddOn(data));
  } catch {
    // No signal. Keep what we had.
  }
}
/** Only asked once Same-Day Stores is on for this person. There's nothing to offer before that. */
export function useAddOn(): AddOn {
  const { shop } = useShop(), open = shop.status === "ready" && shop.data?.on === true;
  useFocusEffect(useCallback(() => { if (open) void refreshAddOn(); }, [open]));
  const held = useStore();
  return open ? held : OFF;
}
/** Asking for offers by push, or not. It moves back if it didn't save. */
export function useOfferPush(): { problem: string | null; set: (on: boolean) => Promise<void> } {
  const [problem, setProblem] = useState<string | null>(null);
  const set = async (on: boolean) => {
    setProblem(null);
    useStore.setState({ push: on });
    const failed = await supabase.rpc("set_offer_push", { p_on: on }).then(({ error }) => Boolean(error), () => true);
    if (!failed) return;
    useStore.setState({ push: !on });
    setProblem("That wasn't saved. Try again.");
  };
  return { problem, set };
}
