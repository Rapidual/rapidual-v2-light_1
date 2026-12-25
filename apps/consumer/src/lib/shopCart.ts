import type { Product, StorePage } from "@/data/shop";
import { MAX_EACH, type CartLine } from "@/store/shopCart";

export interface CheckedLine { product: Product; qty: number; /** The price when they added it, if it's different now. */ was: number | null; /** Fewer are left than they asked for. */ short: boolean }
export interface CheckedCart {
  stores: { store: StorePage; lines: CheckedLine[]; subtotalCents: number }[];
  /** No longer for sale, or sold out. Their names, so it can be said plainly. */
  gone: { id: string; name: string }[];
  subtotalCents: number;
}

/** The cart against what the stores have right now. Prices and stock are always theirs. */
export function checkCart(lines: Readonly<Record<string, CartLine>>, products: readonly Product[], stores: readonly StorePage[]): CheckedCart {
  const byId = new Map(products.map((p) => [p.id, p]));
  const out: CheckedCart = { stores: [], gone: [], subtotalCents: 0 };
  for (const [id, line] of Object.entries(lines)) {
    const product = byId.get(id);
    const store = product && stores.find((s) => s.id === product.storeId);
    if (!product || !store || product.stock === 0) {
      out.gone.push({ id, name: line.name });
      continue;
    }
    const qty = Math.min(line.qty, MAX_EACH, product.stock ?? MAX_EACH);
    let group = out.stores.find((g) => g.store.id === store.id);
    if (!group) out.stores.push(group = { store, lines: [], subtotalCents: 0 });
    group.lines.push({ product, qty, was: line.seenCents === product.priceCents ? null : line.seenCents, short: qty < line.qty });
    group.subtotalCents += product.priceCents * qty;
    out.subtotalCents += product.priceCents * qty;
  }
  return out;
}

/** Stores further apart than this need a second trip. Westcliff to Marine Avenue is about 4. */
export const ONE_TRIP_MILES = 5;

export function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 3959 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Whether one driver can stop at all of them in one go. */
export const oneTrip = (stores: readonly { lat: number; lng: number }[]): boolean =>
  stores.every((a, i) => stores.slice(i + 1).every((b) => milesBetween(a, b) <= ONE_TRIP_MILES));
