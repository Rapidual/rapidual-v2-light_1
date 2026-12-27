import { create } from "zustand";
import { supabase } from "@/lib/supabase";
import { isRow } from "./driverPay";

export interface PlantOrder { name: string; backOn: string | null; backWith: string | null }
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** Whose laundry each order is, and when it goes back. WashHQ can't open a stop, because its note has the gate code. */
export const usePlant = create<{ orders: ReadonlyMap<string, PlantOrder>; load: () => Promise<void> }>()((set) => ({
  orders: new Map(),
  load: async () => {
    try {
      const { data, error } = await supabase.rpc("plant_names");
      if (error || !Array.isArray(data)) return;
      set({ orders: new Map(data.filter(isRow).flatMap((r) => { const id = text(r.order_id), name = text(r.name); return id && name ? [[id, { name, backOn: text(r.back_on), backWith: text(r.back_with) }] as const] : []; })) });
    } catch {
      // The tags still say which bag it is.
    }
  },
}));
