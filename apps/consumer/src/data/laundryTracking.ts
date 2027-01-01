import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { supabase } from "@/lib/supabase";
import { useDelight } from "@/lib/delight";
import { readTracking, type Tracking } from "@/sameday/data";

export type LaundryTracking = Tracking & { leg: "pickup" | "return" };
export const TRACK_MS = 10_000;

export function readLaundryTracking(data: unknown): LaundryTracking | null {
  const t = readTracking(data), leg = (data as { leg?: unknown } | null)?.leg;
  return t && (leg === "pickup" || leg === "return") ? { ...t, leg } : null;
}

/** Undefined when it couldn't be asked. What's on screen stays. */
export async function fetchLaundryTracking(orderId: string): Promise<LaundryTracking | null | undefined> {
  try {
    const { data, error } = await supabase.rpc("laundry_tracking", { p_order: orderId });
    return error ? undefined : readLaundryTracking(data);
  } catch {
    return undefined;
  }
}

/** Who's coming and when, asked again every ten seconds while the app is open. Null while it's off or there's nothing to say. */
export function useLaundryTracking(orderId: string | null): { on: boolean; tracking: LaundryTracking | null; /** When the server last answered. */ heardAt: number | null } {
  const on = useDelight("eta");
  const [found, setFound] = useState<{ id: string; tracking: LaundryTracking | null; at: number } | null>(null);
  useEffect(() => {
    if (!on || !orderId) return;
    let current = true;
    const look = () => void fetchLaundryTracking(orderId).then((t) => { if (current && t !== undefined) setFound({ id: orderId, tracking: t, at: Date.now() }); });
    look();
    const timer = setInterval(() => { if (AppState.currentState === "active") look(); }, TRACK_MS);
    // Back from a locked phone: ask now, not at the next turn.
    const back = AppState.addEventListener("change", (s) => { if (s === "active") look(); });
    return () => { current = false; clearInterval(timer); back.remove(); };
  }, [on, orderId]);
  const mine = on && orderId && found?.id === orderId ? found : null;
  return { on, tracking: mine?.tracking ?? null, heardAt: mine?.at ?? null };
}
