import { create } from "zustand";
import { supabase } from "@/lib/supabase";
import { isLive } from "@/lib/live";

/** One row of retail_products, the table stripe-charge-cart prices from. */
export interface RetailProduct {
  id: string;
  retailerId: string;
  name: string;
  unitPriceCents: number;
}

interface CatalogState {
  byId: Record<string, RetailProduct>;
  status: "idle" | "loading" | "ready" | "error";
  hydrate: () => Promise<void>;
}

async function fetchProducts(): Promise<RetailProduct[] | null> {
  if (!(await isLive())) return null;
  const { data, error } = await supabase
    .from("retail_products")
    .select("id, retailer_id, name, unit_price_cents")
    .eq("active", true);
  if (error || !data) return null;
  return data.map((r) => ({
    id: r.id as string,
    retailerId: r.retailer_id as string,
    name: r.name as string,
    unitPriceCents: r.unit_price_cents as number,
  }));
}

export const useRetailCatalog = create<CatalogState>((set) => ({
  byId: {},
  status: "idle",
  hydrate: async () => {
    set({ status: "loading" });
    let rows: RetailProduct[] | null = null;
    try {
      rows = await fetchProducts();
    } catch {
      rows = null;
    }
    if (!rows) {
      set({ status: "error" });
      return;
    }
    set({ byId: Object.fromEntries(rows.map((p) => [p.id, p])), status: "ready" });
  },
}));

/** Cents for the lines the server can price. A product it does not sell counts as nothing. */
export function cartSubtotalCents(items: Record<string, number>, byId: Record<string, RetailProduct>): number {
  return Object.entries(items).reduce((sum, [id, qty]) => sum + (byId[id]?.unitPriceCents ?? 0) * qty, 0);
}
