import { fetchProductsById, type Product } from "@/data/shop";
import type { ShopOrder } from "@/data/shopOrder";
import { MAX_EACH, useShopCart } from "@/store/shopCart";

/** What they picked, not what the store sent instead. */
const picked = (o: Pick<ShopOrder, "items">) => o.items.filter((i) => i.replaces === null);

/** Puts an order back in the cart at today's prices. `missing` names what isn't sold now. Null when it couldn't be checked. */
export async function orderAgain(order: ShopOrder): Promise<{ added: number; missing: string[] } | null> {
  const items = picked(order);
  const found = await fetchProductsById(items.flatMap((i) => i.productId ?? []));
  if (!found) return null;
  const now = new Map(found.map((p) => [p.id, p]));
  const cart = useShopCart.getState();
  const missing: string[] = [];
  let added = 0;
  for (const i of items) {
    const p = i.productId ? now.get(i.productId) : undefined;
    if (!p || p.stock === 0) { missing.push(i.name); continue; }
    // Already in the cart from a first tap. Twice isn't what they meant.
    const has = cart.lines[p.id]?.qty ?? 0, want = Math.min(i.qty, MAX_EACH, p.stock ?? MAX_EACH);
    if (want > has) cart.add(p, want - has);
    added += 1;
  }
  return { added, missing };
}

export const AGAIN = 8;
/** What they've had delivered, most recent first, that's still for sale. */
export async function boughtBefore(orders: readonly ShopOrder[]): Promise<Product[] | undefined> {
  const ids = [...new Set(orders.filter((o) => o.delivery === "delivered").flatMap((o) => picked(o).flatMap((i) => (i.confirmed ? i.productId ?? [] : []))))].slice(0, 40);
  const found = await fetchProductsById(ids);
  if (!found) return undefined;
  const by = new Map(found.map((p) => [p.id, p]));
  return ids.flatMap((id) => { const p = by.get(id); return p && p.stock !== 0 ? [p] : []; }).slice(0, AGAIN);
}
